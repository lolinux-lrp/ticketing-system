import { NextResponse, NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { getServerSession } from "next-auth/next";
import { authOptions } from "@/lib/auth";
import { z } from "zod";
import { sendInviteEmail } from "@/lib/email";
import { randomBytes } from "crypto";
import { can } from "@/lib/auth/policy";

const inviteSchema = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters").max(100, "Name is too long"),
  email: z.string().trim().toLowerCase().email("Invalid email address"),
  role: z.enum(["USER", "ADMIN"]),
});

const ROLE_RANK: Record<string, number> = { CUSTOMER: 0, USER: 1, ADMIN: 2 };
const INVITE_TTL_MS = 48 * 60 * 60 * 1000; // 48 hours

async function issuePasswordSetupToken(email: string): Promise<{ token: string; expires: Date }> {
  await prisma.verificationToken.deleteMany({
    where: { identifier: { equals: email, mode: "insensitive" } },
  });

  const token = randomBytes(32).toString("hex");
  const expires = new Date(Date.now() + INVITE_TTL_MS);
  await prisma.verificationToken.create({
    data: { identifier: email, token, expires },
  });

  return { token, expires };
}

export async function POST(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);

    if (!session || !session.user || !can(session.user, "user:invite")) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
    }

    const body = await req.json();
    const result = inviteSchema.safeParse(body);

    if (!result.success) {
      return NextResponse.json(
        { error: result.error.issues[0].message },
        { status: 400 },
      );
    }

    const { name, email, role } = result.data;
    const APP_BASE_URL = process.env.APP_BASE_URL;
    if (!APP_BASE_URL) {
      throw new Error("Missing required environment variable: APP_BASE_URL");
    }

    const existingUser =
      (await prisma.user.findUnique({ where: { email } })) ??
      (await prisma.user.findFirst({
        where: { email: { equals: email, mode: "insensitive" } },
      }));

    if (existingUser) {
      if (existingUser.deletedAt) {
        return NextResponse.json(
          { error: "This account is deactivated. Please reactivate the user first." },
          { status: 409 },
        );
      }

      const currentRank = ROLE_RANK[existingUser.role] ?? 0;
      const targetRank = ROLE_RANK[role] ?? 0;

      // Already has the exact role being invited to
      if (existingUser.role === role) {
        // Prior invitee whose password is still unset — issue a fresh 48-hour setup link
        if (!existingUser.password) {
          const updated = await prisma.user.update({
            where: { id: existingUser.id },
            data: {
              email,
              name: existingUser.name ?? name,
            },
          });

          const { token } = await issuePasswordSetupToken(email);
          const setPasswordUrl = `${APP_BASE_URL}/set-password?token=${token}&email=${encodeURIComponent(email)}`;

          try {
            await sendInviteEmail({
              name: updated.name ?? name,
              email,
              role,
              signupUrl: setPasswordUrl,
              isUpgrade: false,
            });
          } catch (emailError) {
            await prisma.verificationToken.deleteMany({
              where: { identifier: email, token },
            });
            throw emailError;
          }

          return NextResponse.json(
            {
              message: `A fresh password setup link has been sent to ${email}.`,
              user: updated,
            },
            { status: 200 },
          );
        }

        return NextResponse.json(
          { error: `This user is already ${role === "ADMIN" ? "an Admin" : "an Agent"}.` },
          { status: 409 },
        );
      }

      // Trying to invite an ADMIN to become a USER — that's a demotion, refuse it
      if (targetRank < currentRank) {
        return NextResponse.json(
          { error: `Cannot invite an ${existingUser.role} to a lower role (${role}). Change their role manually if needed.` },
          { status: 409 },
        );
      }

      // Role upgrade (e.g. CUSTOMER → USER, CUSTOMER → ADMIN, USER → ADMIN)
      const needsPasswordSetup = !existingUser.password;
      const updated = await prisma.user.update({
        where: { id: existingUser.id },
        data: {
          role,
          email,
          ...(!existingUser.name ? { name } : {}),
        },
      });

      let issuedToken: string | null = null;
      let setPasswordUrl: string | undefined;

      if (needsPasswordSetup) {
        const { token } = await issuePasswordSetupToken(email);
        issuedToken = token;
        setPasswordUrl = `${APP_BASE_URL}/set-password?token=${token}&email=${encodeURIComponent(email)}`;
      }

      try {
        await sendInviteEmail({
          name: updated.name ?? name,
          email,
          role,
          signupUrl: setPasswordUrl,
          isUpgrade: true,
        });
      } catch (emailError) {
        // Rollback token (if issued) and role upgrade if email fails to send
        if (issuedToken) {
          await prisma.verificationToken.deleteMany({
            where: { identifier: email, token: issuedToken },
          });
        }
        await prisma.user.update({
          where: { id: existingUser.id },
          data: {
            role: existingUser.role,
            email: existingUser.email,
            name: existingUser.name,
          },
        });
        throw emailError;
      }

      return NextResponse.json({
        message: needsPasswordSetup
          ? `${updated.name ?? email}'s role has been upgraded to ${role} and a password setup link has been sent.`
          : `${updated.name ?? email}'s role has been upgraded to ${role}. They have been notified.`,
        user: updated,
      }, { status: 200 });
    }

    // New user — create with normalized lowercase email and no password, then issue a 48h setup token
    const newUser = await prisma.user.create({
      data: { name, email, role, password: null },
    });

    const { token } = await issuePasswordSetupToken(email);
    const setPasswordUrl = `${APP_BASE_URL}/set-password?token=${token}&email=${encodeURIComponent(email)}`;

    try {
      await sendInviteEmail({
        name,
        email,
        role,
        signupUrl: setPasswordUrl,
        isUpgrade: false,
      });
    } catch (emailError) {
      // Rollback: delete the token and user row if email fails to send
      await prisma.verificationToken.deleteMany({
        where: { identifier: email, token },
      });
      await prisma.user.delete({ where: { id: newUser.id } });
      throw emailError;
    }

    return NextResponse.json({ user: newUser }, { status: 201 });

  } catch (error) {
    console.error("Error inviting user:", error);
    return NextResponse.json(
      { error: "Failed to process invite. Please try again." },
      { status: 500 },
    );
  }
}
