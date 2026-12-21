import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { prisma } from '@/lib/prisma';
import { EmailTemplates } from '@/lib/email-templates';
import { sendSystemEmail } from '@/lib/email';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    if (process.env.NODE_ENV !== 'development') {
      const authHeader = req.headers.get('authorization') || '';
      
      if (!process.env.CRON_SECRET) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
      }

      let isCronSecretValid = false;
      try {
        const expectedHeader = `Bearer ${process.env.CRON_SECRET}`;
        const a = Buffer.from(authHeader, 'utf8');
        const b = Buffer.from(expectedHeader, 'utf8');
        if (a.length === b.length) {
          isCronSecretValid = crypto.timingSafeEqual(a, b);
        }
      } catch {
        // Safe to ignore, validation remains false
      }
      
      if (!isCronSecretValid) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
      }
    }

    const execEscalationEmails = (process.env.EXEC_ESCALATION_EMAIL || '').split(',').map(e => e.trim()).filter(e => e).join(', ');
    const excludedEmails = (process.env.SLA_EXCLUDED_EMAILS || '').split(',').map(e => e.trim()).filter(e => e);

    // SLA Evaluation Logic
    const openTickets = await prisma.ticket.findMany({
      where: {
        status: { notIn: ['RESOLVED', 'CLOSED'] },
        OR: [
          { adminEscalatedAt: null },
          { execEscalatedAt: null }
        ]
      },
      include: {
        assignedTo: true,
      },
      orderBy: [
        { createdAt: 'asc' },
        { id: 'asc' }
      ],
      take: 50
    });

    // Get admins
    const admins = await prisma.user.findMany({
      where: { role: 'ADMIN', deletedAt: null },
      select: { email: true }
    });
    
    const adminEmails = admins.map(a => a.email).filter(e => e && !excludedEmails.includes(e)) as string[];
    let processedCount = 0;

    const now = new Date();

    for (const ticket of openTickets) {
      try {
        const createdHrs = (now.getTime() - ticket.createdAt.getTime()) / (1000 * 60 * 60);
        let thresholdHrs = 4;
        if (ticket.priority === 'P1') thresholdHrs = 1;
        if (ticket.priority === 'P2') thresholdHrs = 2;

        // Level 1: Admin Escalation
        if (createdHrs > thresholdHrs && !ticket.adminEscalatedAt) {
          if (adminEmails.length > 0) {
            const rendered = EmailTemplates.renderSLAAdminWarning({
              ticketId: ticket.id,
              title: ticket.title,
              priority: ticket.priority,
              hoursOpen: createdHrs.toFixed(1)
            });
            await sendSystemEmail({
              to: adminEmails.join(', '),
              fromName: 'TicketFlow SLA',
              subject: rendered.subject,
              html: rendered.html,
              plainText: rendered.plainText,
            });
            await new Promise(resolve => setTimeout(resolve, 500));
          }
            
          await prisma.ticket.update({
            where: { id: ticket.id },
            data: { adminEscalatedAt: new Date() }
          });
          processedCount++;
        } 
        // Level 2: Executive Escalation
        else if (ticket.adminEscalatedAt && !ticket.execEscalatedAt) {
          const hoursSinceAdmin = (now.getTime() - ticket.adminEscalatedAt.getTime()) / (1000 * 60 * 60);
          if (hoursSinceAdmin > 2) {
            if (execEscalationEmails) {
              const rendered = EmailTemplates.renderSLAExecEscalation({
                ticketId: ticket.id,
                title: ticket.title,
                priority: ticket.priority,
                hoursOpen: createdHrs.toFixed(1)
              });
              await sendSystemEmail({
                to: execEscalationEmails,
                fromName: 'TicketFlow Exec Alerts',
                subject: rendered.subject,
                html: rendered.html,
                plainText: rendered.plainText,
              });
              await new Promise(resolve => setTimeout(resolve, 500));
              
              await prisma.ticket.update({
                where: { id: ticket.id },
                data: { execEscalatedAt: new Date() }
              });
              processedCount++;
            }
          }
        }
      } catch (err) {
        console.error(`Error processing SLA for ticket ${ticket.id}: ${err instanceof Error ? err.message : 'Unknown error'}`);
      }
    }

    return NextResponse.json({ processedCount }, { status: 200 });
  } catch (error) {
    console.error(`Error in SLA engine: ${error instanceof Error ? error.message : 'Unknown error'}`);
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}
