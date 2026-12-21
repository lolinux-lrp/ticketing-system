import { prisma } from "@/lib/prisma";
import { Priority, Role, Prisma } from "@prisma/client";
import { EmailTemplates, escapeHtml } from "@/lib/email-templates";
import {
  sendTicketReplyEmail,
  sendNewTicketNotification,
  sendSystemEmail,
  normalizeMessageId,
} from "@/lib/email";
import { getGraphConfig, graphJson, GraphApiError } from "@/lib/microsoft-graph";
import { revalidatePath, revalidateTag } from "next/cache";
import { broadcastTicketCreated, broadcastTicketMutation } from "@/lib/realtime/emitter";
import { trimIncomingEmail } from "@/lib/email-trimmer";
import {
  GraphMessage,
  GraphRecipient,
  EmailIngestionResult,
  ProcessedTicketResult,
} from "@/types/gmail";

interface GraphMessageListResponse {
  value?: GraphMessage[];
  "@odata.nextLink"?: string;
  "@odata.deltaLink"?: string;
}

const MESSAGE_SELECT =
  "id,subject,from,toRecipients,ccRecipients,bccRecipients,internetMessageId,conversationId,isRead,body,internetMessageHeaders";

async function markMessageRead(mailboxEmail: string, msgId: string): Promise<void> {
  await graphJson(
    `/users/${encodeURIComponent(mailboxEmail)}/messages/${encodeURIComponent(msgId)}`,
    {
      method: "PATCH",
      body: JSON.stringify({ isRead: true }),
    }
  );
}

function formatRecipientsHeader(recipients?: GraphRecipient[]): string {
  if (!recipients || recipients.length === 0) return "";
  return recipients
    .map((r) => {
      const address = r.emailAddress?.address?.trim();
      if (!address) return "";
      const name = r.emailAddress?.name?.trim();
      return name && name.toLowerCase() !== address.toLowerCase()
        ? `${name} <${address}>`
        : address;
    })
    .filter(Boolean)
    .join(", ");
}

function extractRecipientEmails(recipients?: GraphRecipient[]): string[] {
  if (!recipients || recipients.length === 0) return [];
  return recipients
    .map((r) => r.emailAddress?.address?.trim().toLowerCase() || "")
    .filter(Boolean);
}

function stripHtmlToText(html: string): string {
  let clean = html.replace(/<style[^>]*>[\s\S]*?<\/style>/gi, "");
  clean = clean.replace(/<script[^>]*>[\s\S]*?<\/script>/gi, "");
  clean = clean.replace(/<br\s*\/?>/gi, "\n");
  clean = clean.replace(/<\/(p|div|li|tr|h[1-6])>/gi, "\n");
  clean = clean.replace(/<[^>]+>/g, " ");
  clean = clean
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");
  return clean;
}

export async function processIncomingEmails(
  hintedMessageIds: string[] = []
): Promise<EmailIngestionResult> {
  const { mailboxEmail } = getGraphConfig();
  const encodedMailbox = encodeURIComponent(mailboxEmail);
  const mailboxLower = mailboxEmail.toLowerCase();
  const defaultFromLower = process.env.DEFAULT_FROM_EMAIL?.toLowerCase() || "";
  const processedTickets: ProcessedTicketResult[] = [];

  // Fetch projects
  const allProjects = await prisma.project.findMany({
    include: { domains: true },
  });
  const otherProject = allProjects.find((p) => p.name.toLowerCase() === "other");
  if (!otherProject) {
    throw new Error(
      "Fallback project 'Other' does not exist in the database. Please create it via Admin UI."
    );
  }

  const syncState = await prisma.mailSyncState.findUnique({
    where: { mailboxEmail },
  });

  const messagesToProcess: { id: string }[] = hintedMessageIds
    .filter(Boolean)
    .map((id) => ({ id }));
  const MAX_PAGES = 5;

  // Delta Sync Engine
  let deltaSucceeded = false;
  let newDeltaLink: string | undefined;

  try {
    let nextUrl: string | undefined =
      syncState?.deltaLink ||
      `/users/${encodedMailbox}/mailFolders/Inbox/messages/delta?$select=id,isRead&$top=50`;
    let pageCount = 0;

    while (nextUrl && pageCount < MAX_PAGES) {
      const page: GraphMessageListResponse = await graphJson<GraphMessageListResponse>(nextUrl);
      const items = page.value || [];

      for (const item of items) {
        if (item.id && !item["@removed"] && item.isRead !== true) {
          messagesToProcess.push({ id: item.id });
        }
      }

      if (page["@odata.deltaLink"]) {
        newDeltaLink = page["@odata.deltaLink"];
      }
      nextUrl = page["@odata.nextLink"];
      pageCount++;
    }

    deltaSucceeded = true;
  } catch (err: unknown) {
    const isExpiredDelta =
      err instanceof GraphApiError && (err.status === 410 || err.status === 400 || err.status === 404);
    console.warn(
      `[Ingest] Delta sync failed (${isExpiredDelta ? "deltaLink expired/invalid" : "error"}), falling back to unread Inbox query.`,
      err instanceof Error ? err.message : String(err)
    );

    if (isExpiredDelta && syncState?.deltaLink) {
      await prisma.mailSyncState
        .update({
          where: { mailboxEmail },
          data: { deltaLink: null },
        })
        .catch(() => {});
    }
  }

  if (deltaSucceeded && newDeltaLink) {
    await prisma.mailSyncState.upsert({
      where: { mailboxEmail },
      update: {
        deltaLink: newDeltaLink,
        lastSyncedAt: new Date(),
      },
      create: {
        mailboxEmail,
        deltaLink: newDeltaLink,
        lastSyncedAt: new Date(),
      },
    });
  }

  // Fallback to unread Inbox query when delta failed or yielded nothing
  if (!deltaSucceeded || messagesToProcess.length === 0) {
    try {
      let nextUrl: string | undefined =
        `/users/${encodedMailbox}/mailFolders/Inbox/messages?$filter=isRead eq false&$select=id&$top=50`;
      let pageCount = 0;

      while (nextUrl && pageCount < MAX_PAGES) {
        const res: GraphMessageListResponse = await graphJson<GraphMessageListResponse>(nextUrl);
        const msgs = (res.value || []).filter((m): m is { id: string } => Boolean(m.id));
        messagesToProcess.push(...msgs);
        nextUrl = res["@odata.nextLink"];
        pageCount++;
      }
    } catch (err: unknown) {
      console.error(
        "[Ingest] Unread Inbox query failed:",
        err instanceof Error ? err.message : String(err)
      );
    }
  }

  if (messagesToProcess.length === 0) {
    return { processedCount: 0, newTickets: [] };
  }

  // Deduplicate messages to process
  const uniqueMessageIds = Array.from(new Set(messagesToProcess.map((m) => m.id)));

  for (const msgId of uniqueMessageIds) {
    const existingLock = await prisma.processedMessage.findUnique({ where: { id: msgId } });
    if (
      existingLock &&
      (existingLock.status === "COMPLETED" ||
        (existingLock.status === "PROCESSING" &&
          Date.now() - existingLock.lockedAt.getTime() < 5 * 60 * 1000))
    ) {
      continue;
    }

    try {
      if (!existingLock) {
        await prisma.processedMessage.create({
          data: { id: msgId, status: "PROCESSING", lockedAt: new Date() },
        });
      } else {
        await prisma.processedMessage.update({
          where: { id: msgId },
          data: { status: "PROCESSING", lockedAt: new Date() },
        });
      }
    } catch (dbErr: unknown) {
      if (dbErr instanceof Prisma.PrismaClientKnownRequestError && dbErr.code === "P2002") {
        continue;
      }
      console.error(`[Ingest] Database error locking message ${msgId}`, dbErr);
      continue;
    }

    try {
      const fullMsg = await graphJson<GraphMessage>(
        `/users/${encodedMailbox}/messages/${encodeURIComponent(msgId)}?$select=${MESSAGE_SELECT}`
      );

      const senderEmail = (fullMsg.from?.emailAddress?.address || "").trim().toLowerCase();
      const senderName = (fullMsg.from?.emailAddress?.name || senderEmail).trim();
      const subject = fullMsg.subject || "(No Subject)";
      const messageId = fullMsg.internetMessageId || "";
      const toHeader = formatRecipientsHeader(fullMsg.toRecipients);
      const ccHeader = formatRecipientsHeader(fullMsg.ccRecipients);
      const bccHeader = formatRecipientsHeader(fullMsg.bccRecipients);

      let inReplyTo = "";
      let references = "";
      let autoSubmitted = false;
      let isNewsletter = false;

      for (const h of fullMsg.internetMessageHeaders || []) {
        const name = h.name?.toLowerCase();
        if (name === "in-reply-to") inReplyTo = h.value || "";
        if (name === "references") references = h.value || "";
        if (name === "auto-submitted" && h.value && h.value.toLowerCase() !== "no") {
          autoSubmitted = true;
        }
        if (name === "x-autoreply") autoSubmitted = true;
        if (name === "list-unsubscribe" || name === "list-id") isNewsletter = true;
      }

      const isSystemEmail =
        !senderEmail ||
        senderEmail === mailboxLower ||
        (defaultFromLower !== "" && senderEmail === defaultFromLower) ||
        senderEmail.startsWith("noreply@") ||
        senderEmail.startsWith("no-reply@") ||
        senderEmail.startsWith("donotreply@") ||
        senderEmail.startsWith("mailer-daemon@") ||
        senderEmail.startsWith("notifications@") ||
        senderEmail.startsWith("alert@") ||
        senderEmail.startsWith("support@");

      // Infinite Loop Protection
      if (autoSubmitted || isNewsletter || isSystemEmail) {
        await markMessageRead(mailboxEmail, msgId);
        await prisma.processedMessage.update({
          where: { id: msgId },
          data: { status: "COMPLETED" },
        });
        continue;
      }

      const allExtractedCcs = extractRecipientEmails(fullMsg.ccRecipients).filter(
        (email) =>
          email &&
          !email.includes("support@") &&
          email !== mailboxLower &&
          email !== defaultFromLower
      );

      const rawContent = fullMsg.body?.content || "";
      const rawBody =
        fullMsg.body?.contentType?.toLowerCase() === "text"
          ? rawContent
          : stripHtmlToText(rawContent);

      let cleanedBody = trimIncomingEmail(rawBody);
      // Stop extraction at `--` signatures
      cleanedBody = cleanedBody.split(/^--\s*$/m)[0].trim();
      if (!cleanedBody) cleanedBody = "(No Content)";

      const searchContent = (subject + " " + cleanedBody).toLowerCase();
      let scoredPriority: Priority = Priority.P3;

      const p1Regex = /\b(urgent|critical|down|blocker|p1|sev1|asap)\b/;
      const p2Regex = /\b(error|broken|failing|high|issue|p2)\b/;
      const p4Regex = /\b(question|inquiry|info|request|minor|p4)\b/;

      if (p1Regex.test(searchContent)) {
        scoredPriority = Priority.P1;
      } else if (p2Regex.test(searchContent)) {
        scoredPriority = Priority.P2;
      } else if (p4Regex.test(searchContent)) {
        scoredPriority = Priority.P4;
      }

      let extractedDomain = "";
      if (senderEmail.includes("@")) {
        extractedDomain = senderEmail.split("@")[1].trim();
      }

      let matchedProject = otherProject;

      if (extractedDomain) {
        const lowerExtractedDomain = extractedDomain.toLowerCase();
        const projectWithDomain = allProjects.find((p) =>
          p.domains.some((d) => {
            const lowerDbDomain = d.domain.toLowerCase();
            return (
              lowerDbDomain === lowerExtractedDomain ||
              lowerExtractedDomain.endsWith("." + lowerDbDomain)
            );
          })
        );

        if (projectWithDomain) {
          matchedProject = projectWithDomain;
        } else {
          const domainLabels = lowerExtractedDomain.split(".");
          const found = allProjects.find((pr) => {
            const normalizedName = pr.name.toLowerCase().replace(/\s/g, "");
            return normalizedName.length >= 4 && domainLabels.includes(normalizedName);
          });
          if (found) {
            matchedProject = found;
          }
        }
      }

      const user = await prisma.user.upsert({
        where: { email: senderEmail },
        update: { name: senderName },
        create: { email: senderEmail, name: senderName, role: Role.CUSTOMER },
      });

      if (matchedProject.contractEnd && new Date() > new Date(matchedProject.contractEnd)) {
        console.log(
          `[Ingest] Rejected ticket from User ID: ${user.id} - Project contract expired`
        );

        try {
          const deterministicMessageId = `expiration-${msgId}@ticketflow.local`;
          let alreadySent = false;

          try {
            const filter = encodeURIComponent(
              `internetMessageId eq '<${deterministicMessageId}>'`
            );
            const existingMsgs = await graphJson<GraphMessageListResponse>(
              `/users/${encodedMailbox}/mailFolders/SentItems/messages?$filter=${filter}&$select=id&$top=1`
            );
            alreadySent = Boolean(existingMsgs.value && existingMsgs.value.length > 0);
          } catch {
            // Proceed if SentItems filter is unavailable; ProcessedMessage lock still prevents duplicates
          }

          if (!alreadySent) {
            const rendered = EmailTemplates.renderProjectExpiration(
              {
                projectName: matchedProject.name,
                emailSubject: subject,
              },
              matchedProject.expirationSubject || undefined,
              matchedProject.expirationBody || undefined
            );

            await sendSystemEmail({
              to: senderEmail,
              fromName: "TicketFlow",
              subject: rendered.subject,
              html: rendered.html,
              plainText: rendered.plainText,
              messageId: deterministicMessageId,
            });
            await new Promise((resolve) => setTimeout(resolve, 500));
          }
        } catch (emailErr: unknown) {
          console.error(
            `[Ingest] Failed to send expiration email to User ID: ${user.id}`,
            emailErr
          );
        }

        try {
          await markMessageRead(mailboxEmail, msgId);
        } catch (err: unknown) {
          console.error("Failed to mark message as read", err);
        }

        await prisma.processedMessage.update({
          where: { id: msgId },
          data: { status: "COMPLETED" },
        });

        continue;
      }

      const conversationId = fullMsg.conversationId || null;
      const cleanMessageId = normalizeMessageId(messageId) || "";

      let matchedTicket = null;

      const refs = [inReplyTo, ...references.split(/\s+/)]
        .map((r) => normalizeMessageId(r))
        .filter((r): r is string => Boolean(r));

      const orConditions: Prisma.TicketWhereInput[] = [];

      if (conversationId) {
        orConditions.push({ threadId: conversationId });
      }
      if (refs.length > 0) {
        orConditions.push({
          messages: {
            some: {
              messageId: { in: refs },
            },
          },
        });
        orConditions.push({
          messageId: { in: refs },
        });
      }

      if (orConditions.length > 0) {
        matchedTicket = await prisma.ticket.findFirst({
          where: { OR: orConditions },
          include: {
            assignedTo: { select: { email: true } },
            createdBy: { select: { email: true } },
            messages: { select: { messageId: true }, orderBy: { createdAt: "desc" } },
          },
        });
      }

      if (matchedTicket) {
        if (matchedTicket.status === "CLOSED" || matchedTicket.status === "RESOLVED") {
          const rendered = EmailTemplates.renderTicketClosedBounce({
            ticketId: matchedTicket.id,
            ticketTitle: matchedTicket.title,
            senderName,
            supportUrl: `${process.env.APP_BASE_URL || "http://localhost:3000"}/login`,
          });

          await sendTicketReplyEmail({
            ticket: {
              ...matchedTicket,
              contactEmail: senderEmail,
              assignedTo: null,
              ccEmails: [],
              createdBy: null,
            },
            messageContent: rendered.plainText,
            senderName: "TicketFlow Support",
            htmlOverride: rendered.html,
            subjectOverride: rendered.subject,
          });

          await markMessageRead(mailboxEmail, msgId);
          await prisma.processedMessage.update({
            where: { id: msgId },
            data: { status: "COMPLETED" },
          });
          continue;
        }

        const updatedCcEmails = Array.from(
          new Set([...matchedTicket.ccEmails, ...allExtractedCcs])
        );

        await prisma.ticketMessage.create({
          data: {
            ticketId: matchedTicket.id,
            senderType: "CLIENT",
            senderEmail,
            content: cleanedBody,
            to: toHeader || null,
            cc: ccHeader || null,
            bcc: bccHeader || null,
            messageId: cleanMessageId || null,
          },
        });

        await prisma.ticket.update({
          where: { id: matchedTicket.id },
          data: {
            lastActivityAt: new Date(),
            ccEmails: updatedCcEmails,
            ...(conversationId && !matchedTicket.threadId ? { threadId: conversationId } : {}),
          },
        });

        const recipientsToEcho: string[] = [...updatedCcEmails];
        if (matchedTicket.assignedToId) {
          const assignedUser = await prisma.user.findUnique({
            where: { id: matchedTicket.assignedToId },
          });
          if (assignedUser && assignedUser.email && assignedUser.email !== senderEmail) {
            recipientsToEcho.push(assignedUser.email);
          }
        }

        const creator = await prisma.user.findUnique({
          where: { id: matchedTicket.createdById },
        });
        if (creator && creator.email && creator.email !== senderEmail) {
          recipientsToEcho.push(creator.email);
        }

        const directRecipients = new Set([
          ...extractRecipientEmails(fullMsg.toRecipients),
          ...extractRecipientEmails(fullMsg.ccRecipients),
        ]);

        const finalEchoRecipients = Array.from(new Set(recipientsToEcho)).filter(
          (e) =>
            e !== senderEmail &&
            e !== mailboxLower &&
            e !== defaultFromLower &&
            !e.includes("support@") &&
            !directRecipients.has(e)
        );

        if (finalEchoRecipients.length > 0) {
          const attributedPlainText = `[Reply from: ${senderEmail} via TicketFlow]\n\n${cleanedBody}`;
          const attributedHtml = `<p style="color: #666; font-size: 0.9em; margin-bottom: 15px;">[Reply from: <strong>${escapeHtml(senderEmail)}</strong> via TicketFlow]</p><p>${escapeHtml(cleanedBody).replace(/\n/g, "<br/>")}</p>`;

          await sendSystemEmail({
            to: finalEchoRecipients.join(", "),
            fromName: "TicketFlow",
            subject,
            html: attributedHtml,
            plainText: attributedPlainText,
            inReplyTo: messageId || undefined,
            references: [inReplyTo, messageId].filter(Boolean).join(" ") || undefined,
            threadId: conversationId || undefined,
          });
        }

        revalidatePath("/tickets");
        revalidatePath(`/tickets/${matchedTicket.id}`);
        revalidateTag("tickets", "max");
        revalidateTag(`ticket-${matchedTicket.id}`, "max");

        broadcastTicketMutation(matchedTicket.id, "MESSAGE_ADDED");

        await markMessageRead(mailboxEmail, msgId);

        processedTickets.push({
          ticketId: matchedTicket.id,
          title: matchedTicket.title,
          priority: matchedTicket.priority,
          projectName: matchedProject.name,
        });

        await prisma.processedMessage.update({
          where: { id: msgId },
          data: { status: "COMPLETED" },
        });

        continue;
      }

      const ticket = await prisma.$transaction(async (tx) => {
        const newTicket = await tx.ticket.create({
          data: {
            title: subject,
            description: cleanedBody,
            priority: scoredPriority,
            createdById: user.id,
            projectId: matchedProject.id,
            contactEmail: senderEmail,
            threadId: conversationId,
            messageId: cleanMessageId || null,
            ccEmails: Array.from(new Set(allExtractedCcs)),
          },
          include: { project: true },
        });

        // NOTE: We intentionally do NOT create a TicketMessage here.
        // The opening email body is stored in ticket.description and displayed
        // in the "Original Issue" card on the detail page.

        return newTicket;
      });

      await sendNewTicketNotification({
        clientEmail: senderEmail,
        ticketCcEmails: Array.from(new Set(allExtractedCcs)),
        ticketTitle: ticket.title,
        projectName: ticket.project?.name || "Unknown Project",
        ticketId: ticket.id,
        messageId: messageId || undefined,
        threadId: conversationId || undefined,
      }).catch((err: unknown) => console.error("Failed to send new ticket email", err));

      revalidatePath("/tickets");
      revalidateTag("tickets", "max");
      revalidateTag(`ticket-${ticket.id}`, "max");
      broadcastTicketCreated(ticket.id);

      await markMessageRead(mailboxEmail, msgId);

      processedTickets.push({
        ticketId: ticket.id,
        title: ticket.title,
        priority: ticket.priority,
        projectName: matchedProject.name,
      });

      await prisma.processedMessage.update({
        where: { id: msgId },
        data: { status: "COMPLETED" },
      });
    } catch (err: unknown) {
      console.error(
        `[Ingest] Error processing message ${msgId}. Continuing to next message.`,
        err
      );
      try {
        await prisma.processedMessage.update({
          where: { id: msgId },
          data: { status: "FAILED" },
        });
      } catch (updateErr) {
        console.error("Failed to update lock to FAILED", updateErr);
      }
    }
  }

  return {
    processedCount: processedTickets.length,
    newTickets: processedTickets,
  };
}
