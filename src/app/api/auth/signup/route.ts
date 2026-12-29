import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { signupSchema } from "@/lib/validations/auth";

export async function POST(req: Request) {
    try {
        const body = await req.json();

        const result = signupSchema.safeParse(body);
        if (!result.success) {
            return NextResponse.json(
                { error: result.error.issues[0].message },
                { status: 400 }
            );
        }

        const { name, email, password, token } = result.data;
        const hashedPassword = await bcrypt.hash(password, 10);

        const existingUser =
            (await prisma.user.findUnique({ where: { email } })) ??
            (await prisma.user.findFirst({
                where: { email: { equals: email, mode: "insensitive" } },
            }));

        if (existingUser) {
            if (existingUser.deletedAt) {
                return NextResponse.json(
                    { error: "This account is deactivated. Please contact an administrator." },
                    { status: 403 }
                );
            }

            if (existingUser.password) {
                // Already has a password — fully registered
                return NextResponse.json(
                    { error: "An account with this email already exists." },
                    { status: 409 }
                );
            }

            if (!token) {
                return NextResponse.json(
                    { error: "An invite token is required to complete registration for this email." },
                    { status: 403 }
                );
            }

            const verificationToken =
                (await prisma.verificationToken.findUnique({
                    where: { identifier_token: { identifier: email, token } },
                })) ??
                (await prisma.verificationToken.findFirst({
                    where: {
                        token,
                        identifier: { equals: email, mode: "insensitive" },
                    },
                }));

            if (!verificationToken || verificationToken.expires < new Date()) {
                return NextResponse.json(
                    { error: "Invalid or expired invite token." },
                    { status: 403 }
                );
            }

            // Invited user (exists in DB but no password yet) — set their password,
            // normalize email, and update name, while keeping their assigned role
            let updated;
            try {
                [updated] = await prisma.$transaction([
                    prisma.user.update({
                        where: { id: existingUser.id },
                        data: { name, email, password: hashedPassword },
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
            } catch (error: unknown) {
                console.error("Signup transaction error:", error);
                if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025") {
                    return NextResponse.json(
                        { error: "Failed to process invite token. It may be invalid or expired." },
                        { status: 400 }
                    );
                }
                return NextResponse.json(
                    { error: "Something went wrong. Please try again." },
                    { status: 500 }
                );
            }

            // eslint-disable-next-line @typescript-eslint/no-unused-vars
            const { password: _, ...userWithoutPassword } = updated;
            return NextResponse.json({ user: userWithoutPassword }, { status: 200 });
        }

        // Brand new user
        const user = await prisma.user.create({
            data: { name, email, password: hashedPassword },
        });

        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        const { password: _, ...userWithoutPassword } = user;
        return NextResponse.json({ user: userWithoutPassword }, { status: 201 });

    } catch (error) {
        console.error("Signup error:", error);
        return NextResponse.json(
            { error: "Something went wrong. Please try again." },
            { status: 500 }
        );
    }
}
