import { NextResponse, NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import bcrypt from "bcryptjs";
import { z } from "zod";

const setPasswordSchema = z.object({
  email: z.string().trim().toLowerCase().email("Invalid email address"),
  token: z.string().trim().min(1, "Token is required"),
  password: z
    .string()
    .min(6, "Password must be at least 6 characters")
    .max(100, "Password is too long"),
});

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const result = setPasswordSchema.safeParse(body);

    if (!result.success) {
      const firstError = result.error.issues[0];
      return NextResponse.json(
        { error: firstError.message },
        { status: 400 },
      );
    }

    const { email, token, password } = result.data;

    // Find verification token (exact normalized match first, case-insensitive fallback for legacy tokens)
    const verificationToken =
      (await prisma.verificationToken.findUnique({
        where: {
          identifier_token: {
            identifier: email,
            token,
          },
        },
      })) ??
      (await prisma.verificationToken.findFirst({
        where: {
          token,
          identifier: { equals: email, mode: "insensitive" },
        },
      }));

    if (!verificationToken) {
      return NextResponse.json(
        { error: "Invalid or expired token." },
        { status: 400 },
      );
    }

    if (verificationToken.expires < new Date()) {
      await prisma.verificationToken.deleteMany({
        where: {
          identifier: verificationToken.identifier,
          token: verificationToken.token,
        },
      });
      return NextResponse.json(
        { error: "This link has expired. Please request a new invite." },
        { status: 400 },
      );
    }

    const targetUser =
      (await prisma.user.findUnique({ where: { email } })) ??
      (await prisma.user.findFirst({
        where: { email: { equals: email, mode: "insensitive" } },
      }));

    if (!targetUser || targetUser.deletedAt) {
      return NextResponse.json(
        { error: "Invalid or expired token." },
        { status: 400 },
      );
    }

    const hashedPassword = await bcrypt.hash(password, 10);

    await prisma.$transaction([
      prisma.user.update({
        where: { id: targetUser.id },
        data: {
          email,
          password: hashedPassword,
        },
      }),
      prisma.verificationToken.delete({
        where: {
          identifier_token: {
            identifier: verificationToken.identifier,
            token: verificationToken.token,
          },
        },
      }),
    ]);

    return NextResponse.json({ success: true }, { status: 200 });
  } catch (error) {
    console.error("Error setting password:", error);
    return NextResponse.json(
      { error: "Failed to set password" },
      { status: 500 },
    );
  }
}
