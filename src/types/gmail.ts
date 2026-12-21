export interface GraphEmailAddress {
  name?: string;
  address?: string;
}

export interface GraphRecipient {
  emailAddress?: GraphEmailAddress;
}

export interface GraphInternetMessageHeader {
  name?: string;
  value?: string;
}

export interface GraphMessage {
  id: string;
  subject?: string | null;
  from?: GraphRecipient | null;
  toRecipients?: GraphRecipient[];
  ccRecipients?: GraphRecipient[];
  bccRecipients?: GraphRecipient[];
  internetMessageId?: string | null;
  conversationId?: string | null;
  isRead?: boolean;
  body?: {
    contentType?: "text" | "html" | string;
    content?: string;
  } | null;
  internetMessageHeaders?: GraphInternetMessageHeader[];
  "@removed"?: { reason?: string };
}

export interface GraphNotificationItem {
  subscriptionId?: string;
  changeType?: string;
  clientState?: string;
  resource?: string;
  resourceData?: {
    id?: string;
    "@odata.type"?: string;
    "@odata.id"?: string;
  };
}

export interface GraphNotificationPayload {
  value?: GraphNotificationItem[];
}

export interface ProcessedTicketResult {
  ticketId: string;
  title: string;
  priority: string;
  projectName: string;
}

export interface EmailIngestionResult {
  processedCount: number;
  newTickets: ProcessedTicketResult[];
}

export interface WatchOperationResult {
  success: boolean;
  subscriptionId?: string;
  expiration?: string;
  error?: string;
}
