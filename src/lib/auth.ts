import { NextAuthOptions } from "next-auth";
import CredentialsProvider from "next-auth/providers/credentials";
import GoogleProvider from "next-auth/providers/google";
import { PrismaAdapter } from "@auth/prisma-adapter";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { loginSchema } from "@/lib/validations/auth";
import type { Adapter, AdapterUser } from "next-auth/adapters";

const baseAdapter = PrismaAdapter(prisma) as Adapter;

const normalizedAdapter: Adapter = {
    ...baseAdapter,
    async getUserByEmail(rawEmail): Promise<AdapterUser | null> {
        const normalizedEmail = rawEmail.trim().toLowerCase();
        if (baseAdapter.getUserByEmail) {
            const exact = await baseAdapter.getUserByEmail(normalizedEmail);
            if (exact) return exact;
        }
        const found = await prisma.user.findFirst({
            where: { email: { equals: normalizedEmail, mode: "insensitive" } },
        });
        if (!found || !found.email) return null;
        return {
            id: found.id,
            name: found.name,
            email: found.email.trim().toLowerCase(),
            emailVerified: found.emailVerified,
            image: found.image,
            role: found.role,
        };
    },
    async createUser(data: Omit<AdapterUser, "id">): Promise<AdapterUser> {
        const normalizedEmail = data.email.trim().toLowerCase();
        const created = await prisma.user.create({
            data: {
                name: data.name ?? null,
                email: normalizedEmail,
                image: data.image ?? null,
                emailVerified: data.emailVerified ?? null,
            },
        });
        return {
            id: created.id,
            name: created.name,
            email: created.email ?? normalizedEmail,
            emailVerified: created.emailVerified,
            image: created.image,
            role: created.role,
        };
    },
};

async function findUserByNormalizedEmail(rawEmail: string) {
    const normalizedEmail = rawEmail.trim().toLowerCase();
    const exact = await prisma.user.findUnique({ where: { email: normalizedEmail } });
    if (exact) return exact;
    return prisma.user.findFirst({
        where: { email: { equals: normalizedEmail, mode: "insensitive" } },
    });
}

export const authOptions: NextAuthOptions = {
    adapter: normalizedAdapter,
    session: {
        strategy: "jwt",
    },
    providers: [
        ((GoogleProvider as unknown as { default?: typeof GoogleProvider }).default || GoogleProvider)({
            clientId: process.env.GOOGLE_CLIENT_ID as string,
            clientSecret: process.env.GOOGLE_CLIENT_SECRET as string,
            authorization: { params: { prompt: "select_account" } },
            // Required for Email-to-Ticket Ingestion: When clients from domains like tmbank.in or sib.bank.in submit support emails, our cron route creates a User record with their email and a CUSTOMER role. Because Google natively guarantees email verification, setting allowDangerousEmailAccountLinking to true safely allows NextAuth to automatically link their Google OAuth profile to that pre-existing database row on their first web login, preventing OAuthAccountNotLinked errors.
            allowDangerousEmailAccountLinking: true,
        }),
        ((CredentialsProvider as unknown as { default?: typeof CredentialsProvider }).default || CredentialsProvider)({
            name: "Credentials",
            credentials: {
                email: { label: "Email", type: "email" },
                password: { label: "Password", type: "password" },
            },
            async authorize(credentials: Record<"email" | "password", string> | undefined) {
                const result = loginSchema.safeParse(credentials);
                if (!result.success) return null;

                const { email, password } = result.data;

                const normalizedEmail = email.trim().toLowerCase();
                if (!normalizedEmail) {
                    throw new Error("Email is required for authentication");
                }

                const user = await findUserByNormalizedEmail(normalizedEmail);

                if (!user || !user.password || user.deletedAt) return null;

                const isValidPassword = await bcrypt.compare(password, user.password);
                if (!isValidPassword) return null;

                return {
                    id: user.id,
                    name: user.name,
                    email: user.email ? user.email.trim().toLowerCase() : normalizedEmail,
                    role: user.role,
                };
            },
        }),
    ],
    callbacks: {
        async jwt({ token, user, account }) {
            if (user && account) {
                if (!user.email) {
                    throw new Error("Authentication failed: Provider did not return an email address.");
                }

                const normalizedEmail = user.email.trim().toLowerCase();

                // Fresh login — look up the user strictly by normalized email (with case-insensitive fallback for legacy rows)
                // to get their DB id + role. This is the single source of truth and prevents any token cross-contamination.
                const exactUser = await prisma.user.findUnique({
                    where: { email: normalizedEmail },
                    select: { id: true, role: true, email: true, deletedAt: true },
                });
                const dbUser =
                    exactUser ??
                    (await prisma.user.findFirst({
                        where: { email: { equals: normalizedEmail, mode: "insensitive" } },
                        select: { id: true, role: true, email: true, deletedAt: true },
                    }));

                if (!dbUser || dbUser.deletedAt) {
                    // Brand-new OAuth user: the adapter may not have committed them yet.
                    // Throw to abort the session rather than risk falling back to a stale id.
                    throw new Error("Authentication failed: User record not found after sign-in.");
                }

                token.id = dbUser.id;
                token.role = dbUser.role;
                token.email = dbUser.email;
            } else if (!user && token.id) {
                if (typeof token.id !== "string") {
                    throw new Error("Authentication failed: Invalid session token ID.");
                }

                // Token refresh — re-validate against DB to prevent stale sessions
                const dbUser = await prisma.user.findUnique({
                    where: { id: token.id },
                    select: { id: true, role: true, email: true, deletedAt: true },
                });

                if (!dbUser || dbUser.deletedAt) {
                    // User was deleted — invalidate the token
                    return {} as typeof token;
                }

                token.role = dbUser.role;
                token.email = dbUser.email;
            }
            return token;
        },

        async session({ session, token }) {
            if (session.user && token.id) {
                session.user.id = token.id;
                session.user.role = token.role;
                session.user.email = token.email as string;
            }
            return session;
        },
    },
    pages: {
        signIn: "/login",
    },
};