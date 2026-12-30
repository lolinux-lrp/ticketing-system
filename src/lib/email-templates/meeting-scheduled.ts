import { MeetingScheduledVariables, RenderedEmail } from './types';
import { escapeHtml, validateHttpsUrl, renderEmailBrandHeader } from './index';

export function renderMeetingScheduled(vars: MeetingScheduledVariables): RenderedEmail {
  const safeTitle = escapeHtml(vars.ticketTitle);
  const safeHost = escapeHtml(vars.hostName || "Support Team");
  const safeStartTime = escapeHtml(vars.startTime);
  const safeDuration = escapeHtml(vars.duration.toString());
  const safeUrl = validateHttpsUrl(vars.meetUrl) || '#';

  const plainText = `Hi ${vars.hostName || "Support Team"},

A Google Meet session has been scheduled for your ticket "${vars.ticketTitle}"${vars.ticketId ? ` (ID: ${vars.ticketId})` : ''}.

Details:
- Time: ${vars.startTime}
- Duration: ${vars.duration} minutes
- Link: ${safeUrl !== '#' ? vars.meetUrl : "Unavailable (Please check the ticket dashboard)"}

*Note: You do not need special permissions to enter the room or share your screen.*`;

  const html = `
<!DOCTYPE html>
<html>
<head>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; line-height: 1.6; color: #333; }
    .container { max-width: 600px; margin: 0 auto; padding: 20px; }
    .header { margin-bottom: 20px; border-bottom: 1px solid #e5e7eb; padding-bottom: 10px; }
    .content { background: #f9fafb; padding: 20px; border-radius: 8px; border: 1px solid #e5e7eb; }
    .alert { color: #2563eb; font-weight: bold; margin-bottom: 15px; display: flex; align-items: center; }
    .footer { margin-top: 20px; font-size: 0.875rem; color: #6b7280; }
    .button { display: inline-block; padding: 12px 24px; background-color: #2563eb; color: white; text-decoration: none; border-radius: 6px; font-weight: 600; text-align: center; margin: 20px 0; }
    .details { margin: 15px 0; padding-left: 15px; border-left: 4px solid #cbd5e1; }
  </style>
</head>
<body>
  <div class="container">
    ${renderEmailBrandHeader()}
    <div class="header">
      <h2>Meeting Scheduled</h2>
    </div>
    <div class="content">
      <p>A live video conference room has been provisioned for the ticket <strong>"${safeTitle}"</strong>${vars.ticketId ? ` (ID: ${escapeHtml(vars.ticketId)})` : ''}.</p>
      
      <div class="details">
        <p><strong>Host:</strong> ${safeHost}</p>
        <p><strong>Start Time:</strong> ${safeStartTime}</p>
        <p><strong>Duration:</strong> ${safeDuration} minutes</p>
      </div>

      ${safeUrl !== '#' 
        ? `<a href="${safeUrl}" class="button" style="color: #ffffff;">Join Google Meet Room</a>`
        : `<p style="color: #b91c1c; font-weight: bold; border: 1px solid #b91c1c; padding: 10px; border-radius: 4px; margin: 20px 0;">Warning: The meeting link is unavailable or invalid. Please check the ticket dashboard for updates.</p>`}
      <p style="font-size: 0.875rem; color: #6b7280;"><em>Note: You do not need special permissions to enter the room or share your screen.</em></p>
    </div>
    <div class="footer">
      <p>Thank you,<br/>SunDial Support</p>
    </div>
  </div>
</body>
</html>
  `.trim();

  return {
    subject: `Meeting Scheduled: ${vars.ticketTitle}`, // Will be properly prefixed or cloned by sendTicketReplyEmail
    plainText,
    html
  };
}
