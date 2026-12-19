// Generated 2026-12-19 from the live unauthenticated tools/list response on
// 2026-12-18 (saved in the re-check record docs/research/google-mcp-recheck-2026-12-18.md).
// These are Google's MCP tools that have no local REST-backed counterpart.
// Do not edit by hand; refresh from tools/list when Google changes the surface.
//
// list_events is handled by the existing google_calendar_list_events adapter.

import type { GoogleOnlyToolSpec } from "./google-only.js";

export const GOOGLE_ONLY_TOOLS: GoogleOnlyToolSpec[] = [
  {
    localName: "google_gmail_apply_sensitive_message_label",
    domain: "gmail",
    googleTool: "apply_sensitive_message_label",
    v1Only: true,
    readOnly: false,
    title: "Gmail apply sensitive message label",
    description:
      "Prefer `trash_message` or `mark_message_spam` instead.\n\nAdds a sensitive label (Trash or Spam) to a single message in the authenticated user's Gmail account.\n\nUse `apply_sensitive_message_label` when applying Trash or Spam to exactly 1 message. If the message belongs to a thread that should be labeled as a whole, prefer `trash_thread` or `mark_thread_spam`.\n\nTo find the message ID, use the `get_thread` tool. To find the draft message ID, use tools like `list_drafts`.\n",
    inputSchema: {
      properties: {
        labelOption: {
          description: "Required. The sensitive label option to add.",
          type: "string",
          enum: ["LABEL_OPTION_UNSPECIFIED", "TRASH", "SPAM"],
        },
        messageId: {
          description: "Required. The ID of the message to add the label to.",
          type: "string",
        },
      },
      required: ["messageId", "labelOption"],
    },
  },
  {
    localName: "google_gmail_apply_sensitive_thread_label",
    domain: "gmail",
    googleTool: "apply_sensitive_thread_label",
    v1Only: true,
    readOnly: false,
    title: "Gmail apply sensitive thread label",
    description:
      "Prefer `trash_thread` or `mark_thread_spam` instead.\n\nAdds a sensitive label (Trash or Spam) to a single thread in the authenticated user's Gmail account. This operation affects all messages currently in the thread.\n\nUse `apply_sensitive_thread_label` when applying Trash or Spam to exactly 1 thread.\n",
    inputSchema: {
      properties: {
        labelOption: {
          description: "Required. The sensitive label option to add.",
          type: "string",
          enum: ["LABEL_OPTION_UNSPECIFIED", "TRASH", "SPAM"],
        },
        threadId: {
          description: "Required. The ID of the thread to add the label to.",
          type: "string",
        },
      },
      required: ["threadId", "labelOption"],
    },
  },
  {
    localName: "google_gmail_forward",
    domain: "gmail",
    googleTool: "forward",
    v1Only: true,
    readOnly: false,
    title: "Gmail forward",
    description:
      "Forwards a specific email message in the authenticated user's Gmail account. Optional comments can be added before the forwarded message using `forwardText` for plain text (do NOT format with Markdown) or `htmlBody` for rich HTML. Additional attachments can be included via the `attachments` field (in addition to any attachments on the original message), but the combined size cannot exceed 25MB. Set `includeSignature` to true to append the user's configured Gmail web signature to the forwarded message.\n\nReturns a Message object with the `id`, `threadId`, `originalMessageId`, and `viewUrl` (if available) fields populated.\n",
    inputSchema: {
      properties: {
        attachments: {
          description:
            "Optional. New attachments to include in the forwarded email, in addition to any attachments already present on the original message. The combined size of attachments in the message cannot exceed 25MB. If you need to send files larger than 25MB, upload the file to Drive first and then insert the Drive link into `forwardText` or `htmlBody`.",
          type: "array",
          items: {
            description: "Represents an attachment to be included in an email.",
            type: "object",
            properties: {
              content: {
                description: "Required. The base64-encoded content of the attachment.",
                type: "string",
              },
              filename: {
                description:
                  'Optional. The name of the file to be attached, e.g. "invoice.pdf". Email clients show this name to recipients for both regular and inline attachments. If not provided, the attachment may be received with no name.',
                type: "string",
              },
              id: {
                description:
                  "Output only. When present, contains the ID of an external attachment.",
                type: "string",
              },
              inline: {
                description:
                  "Optional. If `true`, this attachment is handled as inline. An inline attachment is content, such as an image, that is displayed within the body of an HTML email instead of being listed as a separate file for download. To display an inline attachment, add an `img` element to `htmlBody` whose `src` is `cid:attN`, where N is the attachment's zero-based position in `attachments`, counting all attachments. For example, if `attachments` contains a PDF followed by an inline PNG, set `src=\"cid:att1\"` on the PNG's `img` element. Don't reference inline attachments by `filename`. Other images in `htmlBody` are removed. If `false` or absent, defaults to `false`, and it's treated as a regular attachment.",
                type: "boolean",
              },
              mimeType: {
                description:
                  'Optional. The field representing a content or media type must use IANA MIME type, https://www.iana.org/assignments/media-types/media-types.xhtml. If not provided, defaults to "application/octet-stream".',
                type: "string",
              },
            },
            required: ["content"],
          },
        },
        bcc: {
          description:
            'Optional. The blind carbon copy recipients of the email. Each string MUST be a valid plain email address (e.g., "user@example.com").',
          type: "array",
          items: {
            type: "string",
          },
        },
        cc: {
          description:
            'Optional. The carbon copy recipients of the email. Each string MUST be a valid plain email address (e.g., "user@example.com").',
          type: "array",
          items: {
            type: "string",
          },
        },
        forwardText: {
          description:
            "Optional. Plain text comments to add before the forwarded message. Do NOT format this field with Markdown (such as headers `#`, bold `**`, bullet points `*`, or tables `|`). If formatted rich text is desired, use `htmlBody` instead. If `htmlBody` is also provided, this field is treated as the plain-text alternative.",
          type: "string",
        },
        htmlBody: {
          description:
            'Optional. The HTML content of the comments to add before the forwarded message. If provided, this will be used as the rich-text version of the forward comments. Use this field (with valid HTML tags such as `p`, `b`, `ul`, `li`, `h1`) whenever rich text formatting is needed. When adding comments, pass only one of `forwardText` or `htmlBody` (if both are provided, `forwardText` is sent as the plain-text alternative). To display an inline image, use an `img` element with `src="cid:attN"` where N is the zero-based index in `attachments` of an entry with `inline` set to `true` (don\'t reference inline attachments by `filename`); other `img` elements are removed.',
          type: "string",
        },
        includeSignature: {
          description:
            "Optional. Whether to append the user's configured Gmail web signature to the forwarded message. Defaults to false.",
          type: "boolean",
        },
        messageId: {
          description:
            "Required. The unique identifier of the message to forward. A specific `messageId` is required to forward, which can be obtained by retrieving the thread via `get_thread`.",
          type: "string",
        },
        to: {
          description:
            'Optional. The primary recipients of the email. At least one recipient across `to`, `cc`, or `bcc` is required. Each string MUST be a valid plain email address (e.g., "user@example.com").',
          type: "array",
          items: {
            type: "string",
          },
        },
      },
      required: ["messageId"],
    },
  },
  {
    localName: "google_gmail_label_message",
    domain: "gmail",
    googleTool: "label_message",
    v1Only: false,
    readOnly: false,
    title: "Gmail label message",
    description:
      "Adds one or more labels to a specific message in the authenticated user's Gmail account.\n\nTo find the message ID, use the `get_thread` tool. If unsure of a user label's ID, use the `list_labels` tool first to discover available labels and their IDs.\nTo move a message to a different inbox category tab, add the target `CATEGORY_*` label (e.g. `CATEGORY_PERSONAL` for Primary); Gmail automatically removes the previous category.\nTo move a specific message to Trash or mark it as Spam, please use the `trash_message` or `mark_message_spam` tool instead.\n",
    inputSchema: {
      properties: {
        labelIds: {
          description:
            "Required. The IDs of the labels to add. Can be a system label ID (e.g., `INBOX`, `STARRED`, `UNREAD`, `IMPORTANT`) or a user-defined label ID. The tool accepts `labelIds` and not label names. Use the `list_labels` tool to get the corresponding label id to a display name for user-defined labels.",
          type: "array",
          items: {
            type: "string",
          },
        },
        messageId: {
          description: "Required. The ID of the message to add the labels to.",
          type: "string",
        },
      },
      required: ["messageId", "labelIds"],
    },
  },
  {
    localName: "google_gmail_label_thread",
    domain: "gmail",
    googleTool: "label_thread",
    v1Only: false,
    readOnly: false,
    title: "Gmail label thread",
    description:
      "Adds labels to an entire thread in the authenticated user's Gmail account. This operation affects all messages currently in the thread and any future messages added to it.\n\nIf unsure of a user label's ID, use the `list_labels` tool first to discover available labels and their IDs. To move a thread to a different inbox category tab, add the target `CATEGORY_*` label (e.g. `CATEGORY_PERSONAL` for Primary); Gmail automatically removes the previous category. To move a thread to Trash or mark it as Spam, please use the `trash_thread` or `mark_thread_spam` tool instead.\n",
    inputSchema: {
      properties: {
        labelIds: {
          description:
            "Required. The unique identifiers of the labels to add. Can be a system label ID (e.g., `INBOX`, `STARRED`, `UNREAD`, `IMPORTANT`) or a user-defined label ID. The tool accepts `labelIds` and not label names. Use the `list_labels` tool to get the corresponding label id to a display name for user-defined labels.",
          type: "array",
          items: {
            type: "string",
          },
        },
        threadId: {
          description: "Required. The unique identifier of the thread to add labels to.",
          type: "string",
        },
      },
      required: ["threadId", "labelIds"],
    },
  },
  {
    localName: "google_gmail_mark_message_spam",
    domain: "gmail",
    googleTool: "mark_message_spam",
    v1Only: false,
    readOnly: false,
    title: "Gmail mark message spam",
    description:
      "Marks a specific message as Spam in the authenticated user's Gmail account.\n\nTo find the message ID, use the `get_thread` tool.\n",
    inputSchema: {
      properties: {
        messageId: {
          description: "Required. The ID of the message to mark as Spam.",
          type: "string",
        },
      },
      required: ["messageId"],
    },
  },
  {
    localName: "google_gmail_mark_thread_spam",
    domain: "gmail",
    googleTool: "mark_thread_spam",
    v1Only: false,
    readOnly: false,
    title: "Gmail mark thread spam",
    description:
      "Marks an entire thread as Spam in the authenticated user's Gmail account. This operation affects all messages currently in the thread.\n\nUse `mark_thread_spam` when marking a thread as spam, even if it currently contains only 1 message. Marking spam at the thread level ensures all current messages in the thread are marked as Spam.\n",
    inputSchema: {
      properties: {
        threadId: {
          description: "Required. The ID of the thread to mark as Spam.",
          type: "string",
        },
      },
      required: ["threadId"],
    },
  },
  {
    localName: "google_gmail_trash_thread",
    domain: "gmail",
    googleTool: "trash_thread",
    v1Only: false,
    readOnly: false,
    title: "Gmail trash thread",
    description:
      "Moves an entire thread to the Trash (soft delete) in the authenticated user's Gmail account. This operation affects all messages currently in the thread.\n\nThis is the default tool (along with `trash_message`) when a user asks to 'delete', 'remove', or 'get rid of' an email or thread without explicitly requesting permanent, irreversible deletion. Use `trash_thread` when trashing a thread, even if it currently contains only 1 message. Trashing at the thread level ensures all current messages in the thread are moved to Trash.\n",
    inputSchema: {
      properties: {
        threadId: {
          description: "Required. The ID of the thread to move to Trash.",
          type: "string",
        },
      },
      required: ["threadId"],
    },
  },
  {
    localName: "google_gmail_unlabel_message",
    domain: "gmail",
    googleTool: "unlabel_message",
    v1Only: false,
    readOnly: false,
    title: "Gmail unlabel message",
    description:
      "Removes one or more labels from a specific message in the authenticated user's Gmail account. To find the message ID, use the `get_thread` tool. If unsure of a user label's ID, use the `list_labels` tool first to discover available labels and their IDs.",
    inputSchema: {
      properties: {
        labelIds: {
          description:
            "Required. The IDs of the labels to remove. Can be a system label ID (e.g., `INBOX`, `TRASH`, `STARRED`, `UNREAD`, `IMPORTANT`) or a user-defined label ID. `SPAM` cannot be removed with this tool. The tool accepts `labelIds` and not label names. Use the `list_labels` tool to get the corresponding label id to a display name for user-defined labels.",
          type: "array",
          items: {
            type: "string",
          },
        },
        messageId: {
          description: "Required. The ID of the message to remove the labels from.",
          type: "string",
        },
      },
      required: ["messageId", "labelIds"],
    },
  },
  {
    localName: "google_gmail_unlabel_thread",
    domain: "gmail",
    googleTool: "unlabel_thread",
    v1Only: false,
    readOnly: false,
    title: "Gmail unlabel thread",
    description:
      "Removes labels from an entire thread in the authenticated user's Gmail account. This operation affects all messages currently in the thread.\n\nUse `unlabel_thread` when removing labels from an email or thread (such as marking it as read by removing `UNREAD`, archiving it by removing `INBOX`, or removing user-defined labels), even if the thread currently contains only 1 message. If unsure of a user label's ID, use the `list_labels` tool first.\n",
    inputSchema: {
      properties: {
        labelIds: {
          description:
            "Required. The unique identifiers of the labels to remove. Can be a system label ID (e.g., `INBOX`, `TRASH`, `STARRED`, `UNREAD`, `IMPORTANT`) or a user-defined label ID. `SPAM` cannot be removed with this tool. The tool accepts `labelIds` and not label names. Use the `list_labels` tool to get the corresponding label id to a display name for user-defined labels.",
          type: "array",
          items: {
            type: "string",
          },
        },
        threadId: {
          description: "Required. The unique identifier of the thread to remove labels from.",
          type: "string",
        },
      },
      required: ["threadId", "labelIds"],
    },
  },
  {
    localName: "google_gmail_unmark_message_spam",
    domain: "gmail",
    googleTool: "unmark_message_spam",
    v1Only: false,
    readOnly: false,
    title: "Gmail unmark message spam",
    description:
      "Unmarks a specific message as Spam in the authenticated user's Gmail account. This does not return the message to the Inbox; to move it to the Inbox, add the `INBOX` label separately.\n\nTo find the message ID, use the `get_thread` tool.\n",
    inputSchema: {
      properties: {
        messageId: {
          description: "Required. The ID of the message to unmark as Spam.",
          type: "string",
        },
      },
      required: ["messageId"],
    },
  },
  {
    localName: "google_gmail_unmark_thread_spam",
    domain: "gmail",
    googleTool: "unmark_thread_spam",
    v1Only: false,
    readOnly: false,
    title: "Gmail unmark thread spam",
    description:
      "Unmarks an entire thread as Spam in the authenticated user's Gmail account. This does not return the thread to the Inbox; to move it to the Inbox, add the `INBOX` label separately.\n",
    inputSchema: {
      properties: {
        threadId: {
          description: "Required. The ID of the thread to unmark as Spam.",
          type: "string",
        },
      },
      required: ["threadId"],
    },
  },
  {
    localName: "google_gmail_untrash_thread",
    domain: "gmail",
    googleTool: "untrash_thread",
    v1Only: false,
    readOnly: false,
    title: "Gmail untrash thread",
    description:
      "Removes an entire thread from the Trash in the authenticated user's Gmail account. This does not return the thread to the Inbox; to move it to the Inbox, add the `INBOX` label separately.\n",
    inputSchema: {
      properties: {
        threadId: {
          description: "Required. The ID of the thread to remove from Trash.",
          type: "string",
        },
      },
      required: ["threadId"],
    },
  },
  {
    localName: "google_drive_add_comment_reply",
    domain: "drive",
    googleTool: "add_comment_reply",
    v1Only: true,
    readOnly: false,
    title: "Drive add comment reply",
    description: "Call this tool to reply to a comment thread in a Google Drive file.",
    inputSchema: {
      properties: {
        commentId: {
          description:
            "Required. The ID of the comment thread to reply to. This is the same id as the initial comment.",
          type: "string",
        },
        fileId: {
          description: "Required. The ID of the file containing the comment thread.",
          type: "string",
        },
        replyContent: {
          description: "Required. The plain-text content of the reply. This must be non-empty.",
          type: "string",
        },
      },
      required: ["fileId", "commentId", "replyContent"],
    },
  },
  {
    localName: "google_drive_get_shared_drive_metadata",
    domain: "drive",
    googleTool: "get_shared_drive_metadata",
    v1Only: false,
    readOnly: true,
    title: "Drive get shared drive metadata",
    description:
      "Call this tool to find general metadata about a user's shared drive.\n\nIf the shared drive is not found, try using other tools like `list_shared_drives` to find the shared drive the user is requesting.\n",
    inputSchema: {
      properties: {
        sharedDriveId: {
          description: "Required. The ID of the shared drive to get.",
          type: "string",
        },
      },
      required: ["sharedDriveId"],
    },
  },
  {
    localName: "google_drive_list_file_revisions",
    domain: "drive",
    googleTool: "list_file_revisions",
    v1Only: false,
    readOnly: true,
    title: "Drive list file revisions",
    description:
      "Call this tool to list the revisions of a Google Drive file.\n\nIf the file is not found, try using other tools like `search_files` to find the file the user is requesting.\n",
    inputSchema: {
      properties: {
        fileId: {
          description: "Required. The ID of the file to list revisions for.",
          type: "string",
        },
      },
      required: ["fileId"],
    },
  },
  {
    localName: "google_drive_list_shared_drives",
    domain: "drive",
    googleTool: "list_shared_drives",
    v1Only: true,
    readOnly: true,
    title: "Drive list shared drives",
    description:
      "Search for shared drives using a structured query (syntax: `query_term operator values`).\n\nQuery terms & operators:\n\n - `name` (ops: contains, =, !=) — shared drive name\nOther operators: `and`, `or`, `not`.\n\nCombine clauses with `and`, `or`, `not`, and parentheses. String values must be single-quoted; escape embedded quotes as `\\'`. \n\nExamples:\n\n - `name contains 'hello' and name contains 'goodbye'`\nUse `nextPageToken` to paginate. An empty response means no more results.\n",
    inputSchema: {
      properties: {
        pageSize: {
          description: "The maximum number of shared drives to return in each page.",
          type: "integer",
        },
        pageToken: {
          description: "The page token to use for pagination.",
          type: "string",
        },
        query: {
          description: "The query to search for shared drives.",
          type: "string",
        },
      },
    },
  },
  {
    localName: "google_drive_read_file_content",
    domain: "drive",
    googleTool: "read_file_content",
    v1Only: false,
    readOnly: true,
    title: "Drive read file content",
    description:
      "Call this tool to fetch a natural language representation of a known Drive file, and if specified, its comments.\n\nREQUIREMENTS & WORKFLOW:\n - `fileId` is required. You MUST pass an exact Drive file ID returned by a previous discovery tool (`search_files` or `list_recent_files`) or provided explicitly in the user prompt.\n - If given a file title, name, or topic without an explicit `fileId`, you MUST FIRST call `search_files` to find the file and retrieve its `fileId` before invoking this tool.\n - Set `includeComments` to `true` when the user asks about comments, feedback, action items, open questions, or discussion threads on the file, or before replying to or resolving a comment.\n\nThe file content may be incomplete for very large files. The text representation will change over time, so don't make assumptions about the particular format of the text returned by this tool. If supported and specified, comment tags will be included in the content.\n\nSupported Mime Types:\n\n - `application/vnd.google-apps.document` (supports comments)\n - `application/vnd.google-apps.presentation` (supports comments)\n - `application/vnd.google-apps.spreadsheet` (supports comments)\n - `application/pdf` \n - `application/msword` \n - `application/vnd.openxmlformats-officedocument.wordprocessingml.document` \n - `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet` \n - `application/vnd.openxmlformats-officedocument.presentationml.presentation` \n - `application/vnd.oasis.opendocument.spreadsheet` \n - `application/vnd.oasis.opendocument.presentation` \n - `application/vnd.oasis.opendocument.text` \n - `image/png` \n - `image/jpeg` \n - `image/jpg` \n - `text/*` \n - `video/*` (when a transcript is available)\n\nIf the file is not found, try using other tools like `search_files` to find the file the user is requesting using keywords.\n",
    inputSchema: {
      properties: {
        fileId: {
          description: "Required. The ID of the file to retrieve.",
          type: "string",
        },
        includeComments: {
          description:
            "Whether to include comments in the response. Set to true when the user asks about comments, feedback, action items, open questions, or discussion threads on the file, or before replying to or resolving a comment. Comments will be inlined in the text content of the file with a mapping to the comment threads. Note: Comments are only supported for Google Docs, Slides, and Sheets.",
          type: "boolean",
        },
      },
      required: ["fileId"],
    },
  },
  {
    localName: "google_drive_request_access",
    domain: "drive",
    googleTool: "request_access",
    v1Only: true,
    readOnly: false,
    title: "Drive request access",
    description: "Call this tool to request access to a Google Drive file.",
    inputSchema: {
      properties: {
        emailMessage: {
          description:
            "Optional. Optional message embedded in the request. This will appear in the email sent to the owner of the file.",
          type: "string",
        },
        fileId: {
          description: "Required. The ID of the file to request access to.",
          type: "string",
        },
        role: {
          description:
            "Required. The role to request. Supported roles (in descending order of access level): * `writer` * `commenter` * `reader`",
          type: "string",
        },
      },
      required: ["fileId", "role"],
    },
  },
  {
    localName: "google_drive_resolve_comment_thread",
    domain: "drive",
    googleTool: "resolve_comment_thread",
    v1Only: true,
    readOnly: false,
    title: "Drive resolve comment thread",
    description: "Call this tool to resolve or re-open a comment thread in a Google Drive file.",
    inputSchema: {
      properties: {
        commentId: {
          description: "Required. The ID of the comment thread to work on.",
          type: "string",
        },
        fileId: {
          description: "Required. The ID of the file containing the comment thread.",
          type: "string",
        },
        operation: {
          description: "Required. The operation to perform on the comment thread.",
          type: "string",
          enum: ["OPERATION_UNSPECIFIED", "RESOLVE", "REOPEN"],
        },
      },
      required: ["fileId", "commentId", "operation"],
    },
  },
  {
    localName: "google_calendar_search_events",
    domain: "calendar",
    googleTool: "search_events",
    v1Only: false,
    readOnly: true,
    title: "Calendar search events",
    description:
      "Searches events on the user's primary calendar using semantic search. Requires a non-empty `query` string (max 10240 UTF-8 bytes). To list or filter events by time range without a search query, use `list_events` instead.",
    inputSchema: {
      properties: {
        pageSize: {
          description:
            "Optional. Maximum number of entries returned on one result page. Default `20`, max `50` (values above `50` are clamped to `50`).",
          type: "integer",
        },
        pageToken: {
          description:
            "Optional. Token specifying which result page to return. Must be the `nextPageToken` from a previous `search_events` call with the same `query`.",
          type: "string",
        },
        query: {
          description:
            "Required. Non-empty query string to search for events (case-insensitive, max 10240 UTF-8 bytes). Must contain at least one non-whitespace character. Use `list_events` to list or filter events by time range without a search query.",
          type: "string",
        },
      },
      required: ["query"],
    },
  },
  {
    localName: "google_calendar_suggest_time",
    domain: "calendar",
    googleTool: "suggest_time",
    v1Only: false,
    readOnly: true,
    title: "Calendar suggest time",
    description: "Suggests time periods across one or more calendars.",
    inputSchema: {
      properties: {
        attendeeEmails: {
          description:
            "Required. Attendee emails to find free time for. Attendees whose calendar cannot be resolved or accessed are omitted from the calculation and returned in `omittedAttendees`.",
          type: "array",
          items: {
            type: "string",
          },
        },
        durationMinutes: {
          description: "Optional. Min duration of free slot in minutes. Default: `30`.",
          type: "integer",
        },
        endTime: {
          description:
            "Required. Query interval end (ISO 8601). Follows the same rules as `startTime`.",
          type: "string",
        },
        preferences: {
          description: "Preferences to find suggested time.",
          type: "object",
          properties: {
            endHour: {
              description: 'Preferred end hour as "HH:mm" (24-hour format).',
              type: "string",
            },
            excludeWeekends: {
              description: "Exclude weekends.",
              type: "boolean",
            },
            pageSize: {
              description: "Max number of slots to return. Default: `5`.",
              type: "integer",
            },
            startHour: {
              description: 'Preferred start hour as "HH:mm" (24-hour format).',
              type: "string",
            },
          },
        },
        startTime: {
          description:
            "Required. Query interval start (ISO 8601). Pass the local time with no UTC offset and no trailing `Z` (for example `2026-04-30T10:00:00`); only include an offset if the user themselves stated one. If the user named a time zone, leave this without offset and put its IANA name in this request's top-level `timeZone` field.",
          type: "string",
        },
        timeZone: {
          description:
            "Optional. The time zone the search times should be interpreted in (IANA ID, for example `Europe/Zurich`). Only use this parameter if the user explicitly states a time zone, but always set it when they do, even if that time zone looks like the user's own. Otherwise leave it unset: the server resolves the user's time zone automatically.",
          type: "string",
        },
      },
      required: ["attendeeEmails", "startTime", "endTime"],
    },
  },
  {
    localName: "google_chat_list_messages",
    domain: "chat",
    googleTool: "list_messages",
    v1Only: false,
    readOnly: true,
    title: "Chat list messages",
    description:
      "Retrieves messages from a specified Google Chat conversation (Space, direct message (DM) or group DM) in Markdown format. Allows filtering by thread, time range, and number of messages. Additionally, the next page of messages can be retrieved to allow for more context. Private messages (messages only visible to a single user) are filtered out.\n",
    inputSchema: {
      properties: {
        conversationId: {
          description:
            "Required. The ID of the conversation. A conversation can either be a space, direct message (DM) or group DM/Chat. Format: spaces/{space}",
          type: "string",
        },
        endTime: {
          description:
            "Optional. ISO 8601 timestamp to filter messages. Only messages created before this time will be returned.",
          type: "string",
        },
        pageSize: {
          description:
            "Optional. The maximum number of messages to return. The service may return fewer than this value. If unspecified, defaults to 20. The maximum value is 50. If you use a value more than 50, it's automatically changed to 50.",
          type: "integer",
        },
        pageToken: {
          description:
            "Optional. A page token, received from a previous list_messages call. Provide this to retrieve the subsequent page.",
          type: "string",
        },
        startTime: {
          description:
            "Optional. ISO 8601 timestamp to filter messages. Only messages created after this time will be returned.",
          type: "string",
        },
        threadId: {
          description:
            "Optional. The ID of a specific thread within the conversation. If provided, only messages from this thread will be returned. If omitted, messages from all threads in the conversation are considered. Format: spaces/{space}/threads/{thread}",
          type: "string",
        },
      },
      required: ["conversationId"],
    },
  },
  {
    localName: "google_chat_search_messages",
    domain: "chat",
    googleTool: "search_messages",
    v1Only: false,
    readOnly: true,
    title: "Chat search messages",
    description:
      "Searches for Google Chat messages using keywords and filters returning them in Markdown format. Works across all spaces the user has access to, or can be scoped to a specific conversation.\n\nFollow this guidance when deciding to use `search_messages` vs other search or read tools:\n\n- Use `search_messages` when looking for specific message content, keywords, mentions, links, senders or unread messages potentially across multiple spaces or without a known conversation ID.\n- Use `list_messages` when you know the specific space or thread ID and want to read messages sequentially in chronological order.\n- Use `search_conversations` to find space metadata such as conversation IDs by space display name or participants (it searches metadata only, not message contents).\n\nIf `searchParameters` is provided without specific filters, recent messages across conversations accessible to the user are returned.\n",
    inputSchema: {
      properties: {
        pageSize: {
          description:
            "Optional. The maximum number of results to return (max up to 100). If unspecified, at most 25 are returned.",
          type: "integer",
        },
        pageToken: {
          description:
            "Optional. A page token, received from a previous `search_messages` call. Provide this to retrieve the subsequent page.",
          type: "string",
        },
        searchParameters: {
          description: "Required. The search parameters to use for the search.",
          type: "object",
          properties: {
            conversationId: {
              description:
                "Optional. Scopes the search to a specific conversation identifier, as returned from the search_conversations tool. Format: `spaces/{ID}`.",
              type: "string",
            },
            conversationTypes: {
              description: "Optional. Filter by the type of conversation.",
              type: "array",
              items: {
                type: "string",
                enum: [
                  "CONVERSATION_TYPE_UNSPECIFIED",
                  "NAMED_SPACE",
                  "GROUP_CHAT",
                  "DIRECT_MESSAGE",
                ],
              },
            },
            endTime: {
              description:
                "Optional. Filter for messages created before this time. Format: ISO 8601 timestamp.",
              type: "string",
            },
            hasAttachment: {
              description: "Optional. Filter for messages containing at least one attachment.",
              type: "boolean",
            },
            hasLink: {
              description: "Optional. Filter for messages containing at least one URL.",
              type: "boolean",
            },
            isUnread: {
              description:
                "Optional. Filter for messages that have not been read by the calling user.",
              type: "boolean",
            },
            keywords: {
              description: "Optional. A set of keywords which are used to filter the results.",
              type: "array",
              items: {
                type: "string",
              },
            },
            mentionsMe: {
              description:
                "Optional. Filter for messages that explicitly mention the calling user.",
              type: "boolean",
            },
            sender: {
              description:
                "Optional. Filter for messages from a specific user. Either the email or resource name of the sender can be used. User resource names are formatted as `users/{ID}`, where `{ID}` can be a person ID or their email address.",
              type: "string",
            },
            spaceDisplayNames: {
              description:
                "Optional. Filter by a list of space names; space display names are partially matched. Note: Only the top 5 matches are returned.",
              type: "array",
              items: {
                type: "string",
              },
            },
            startTime: {
              description:
                "Optional. Filter for messages created after this time. Format: ISO 8601 timestamp.",
              type: "string",
            },
          },
        },
      },
      required: ["searchParameters"],
    },
  },
  {
    localName: "google_chat_search_conversations",
    domain: "chat",
    googleTool: "search_conversations",
    v1Only: false,
    readOnly: true,
    title: "Chat search conversations",
    description:
      "Searches for Google Chat conversations to find conversation IDs. Named spaces are found by display name (`space_name_query`). Direct messages (DMs) and group chats are found only by participant email addresses (`participants`).\n\nThis tool searches conversation metadata, NOT message contents. To search within message history or find messages by keyword/sender/timestamp, use `search_messages`.\n\nIf only `participants` are provided, this tool finds 1:1 direct messages (if one participant is provided) or group chats (if multiple participants are provided) that include the specified participants and the calling user. Named spaces are not returned.\n\nIf only a `space_name_query` is provided, this tool searches ONLY named spaces where the query is a case-insensitive substring of the space's display name. DMs and group chats are never returned, so do NOT pass a person's name as `space_name_query` to find a DM with them; look up their email address and pass it in `participants` instead.\n\nIf both `participants` and `space_name_query` are provided, this tool finds DMs or group chats by participants and then filters them by display name.\n\nIf neither `participants` nor `space_name_query` are provided, this tool lists named spaces the calling user is a member of (DMs and group chats are not included).\n\nBy default, this tool only lists conversations the calling user is a member of.\n\nDo not set `discoverable_spaces` or `pending_invites` (fields in development) unless explicitly instructed; they are mutually exclusive with each other and with `participants`, and `space_name_query` must be at most 1000 characters (if the server returns `INVALID_ARGUMENT` stating they are not enabled yet, retry without them):\n- `discoverable_spaces = true`: searches named spaces in the caller's organization that are discoverable to the caller and that the caller has neither joined nor been invited to (`page_size` up to 50). Provide `space_name_query` for directory search, or omit it to browse recently active discoverable spaces.\n- Newly created spaces, or spaces that just became discoverable, can take a few minutes to appear in `discoverable_spaces` results. If an expected space is missing, retry later, or use the space's link or ID (`spaces/{space}`) if you have it; joining a space by ID doesn't need search.\n- `pending_invites = true`: lists named spaces and group chats where the caller has a pending invitation, newest invitation first (`page_size` up to 1000; spam invitations and 1:1 direct message requests are excluded). Provide `space_name_query` to filter invitations by case-insensitive display-name substring.\n- When paginating `discoverable_spaces` or `pending_invites` with `page_token`, keep `space_name_query`, `discoverable_spaces`, and `pending_invites` identical to the call that returned `nextPageToken`.\n\nReturns a list of conversation objects containing conversation IDs (format: `spaces/{space}`), display names, conversation types, and last active timestamps.\n\nIMPORTANT: An empty `conversations` list does not mean there are no more results overall. If `nextPageToken` is present, more pages can be fetched. If you get an empty list but a `nextPageToken`, ask the user if you should continue the searching.\n",
    inputSchema: {
      properties: {
        discoverableSpaces: {
          description:
            "Optional. Field in development. Do not use unless explicitly instructed. If true, searches named spaces in the caller's organization that are discoverable to the caller and that the caller has neither joined nor been invited to. `space_name_query` performs a directory search (or browses recently active discoverable spaces when empty). Returned conversations are spaces the caller has not joined; use `conversation_id` to open or join them. Mutually exclusive with `pending_invites` and `participants`.",
          type: "boolean",
        },
        pageSize: {
          description:
            "Optional. The maximum number of spaces to return. The service may return fewer than this value. If unspecified, at most 20 spaces will be returned. The maximum value is 1000; values above 1000 will be coerced to 1000. When `discoverable_spaces` is set, values above 50 are coerced to 50.",
          type: "integer",
        },
        pageToken: {
          description:
            "Optional. A page token, received from a previous `search_conversations` call. Provide this to retrieve the subsequent page. When `discoverable_spaces` or `pending_invites` is set, keep `space_name_query`, `discoverable_spaces`, and `pending_invites` identical to the call that returned the token; those page tokens are bound to the search mode and query and are rejected in any other mode.",
          type: "string",
        },
        participants: {
          description:
            "Optional. List of email addresses of the participants to filter the conversations, excluding the caller. Use this to find direct messages (DMs) and group chats: a single participant returns the 1:1 DM with that person, and multiple participants return group chats containing all of them. Named spaces are not returned when this field is set.",
          type: "array",
          items: {
            type: "string",
          },
        },
        pendingInvites: {
          description:
            "Optional. Field in development. Do not use unless explicitly instructed. If true, lists the caller's pending invitations to named spaces and group chats, newest invitation first. Spam invitations are excluded and 1:1 direct message requests are not included. `space_name_query` filters the invitations by display name (case-insensitive substring match). Returned conversations are ones the caller has a pending invitation to. Mutually exclusive with `discoverable_spaces` and `participants`.",
          type: "boolean",
        },
        spaceNameQuery: {
          description:
            "Optional. The text to search for within conversation display names (case-insensitive substring match). If `participants` is empty, only named spaces are searched and direct messages (DMs) and group chats are never returned, so searching for a person's name here won't find a DM with them. To find a DM or group chat, provide the members' email addresses in `participants` instead. If `participants` is set, this query further filters the matched DMs or group chats by display name.",
          type: "string",
        },
      },
    },
  },
  {
    localName: "google_chat_send_message",
    domain: "chat",
    googleTool: "send_message",
    v1Only: true,
    readOnly: false,
    title: "Chat send message",
    description:
      "Sends a Google Chat message to a conversation with Markdown formatting and optional citations.\n\nThis tool uses a conversation ID, an optional thread ID, a message text, optional inline citations, and optional footer cited sources as inputs.\n\nConversation IDs can be found using the `search_conversations` tool.\n\nIt returns the created message.\n",
    inputSchema: {
      properties: {
        cards: {
          description:
            "Optional. Cards attached to the message. Maximum size is 32 KB per card. Each card is represented as a JSON struct following the Google Chat Card format (Google Workspace UIKit Card / Cards v2). To attach cards to a message, the Chat app must be a member of the space. Images in cards aren't supported. Card identification: * The top-level `name` string field in each card serves as its identifier. * If multiple cards are attached to a message, each card MUST specify a unique, non-empty `name`.",
          type: "array",
          items: {
            type: "object",
            properties: {},
          },
        },
        conversationId: {
          description:
            "Required. The ID of the conversation (e.g., 'spaces/AAAA...') to send the message to.",
          type: "string",
        },
        footerCitedSources: {
          description:
            "Optional. Top-level cited sources displayed as reference cards at the bottom (footer) of the message. A maximum of 50 cited sources are allowed in total across all inline citations and footer sources in a message.",
          type: "array",
          items: {
            description: "A reference to a source of information.",
            type: "object",
            properties: {
              footer: {
                description:
                  'Optional. Additional attribution text displayed in the card footer (e.g. domain name "developers.google.com" or author/org name).',
                type: "string",
              },
              imageUrl: {
                description:
                  "Optional. URL of an image preview thumbnail (must use an https:// URL).",
                type: "string",
              },
              snippet: {
                description:
                  "Optional. A short excerpt or snippet directly from the source. Displayed in the hovercard or footer. Plain text only. Maximum length is 1,000 characters.",
                type: "string",
              },
              title: {
                description:
                  'Required. Plaintext title of the source (e.g., "Google Workspace Developer Preview Program"). Markdown formatting is not supported in titles.',
                type: "string",
              },
              url: {
                description:
                  'Required. The URL of the cited resource (must be a valid http:// or https:// URL, e.g., "https://developers.google.com/workspace/preview").',
                type: "string",
              },
            },
            required: ["title", "url"],
          },
        },
        inlineCitations: {
          description:
            "Optional. Inline citations referenced within `messageText` via `chat-citation` tags. A maximum of 20 inline citations are allowed per message. Unreferenced inline citations (those without a matching `chat-citation` tag in `messageText`) are ignored and do not cause a validation error.",
          type: "array",
          items: {
            description:
              'Citations are inline references that can provide users more detailed information about the inline reference. Corresponding inline citations should be present in the message text wrapped with the `chat-citation` tag with attribute `data-id="{id}"`.',
            type: "object",
            properties: {
              citedSources: {
                description:
                  "Required. One or more sources attached to this citation hovercard. A maximum of 50 cited sources are allowed in total across all inline citations and footer sources in a message.",
                type: "array",
                items: {
                  description: "A reference to a source of information.",
                  type: "object",
                  properties: {
                    footer: {
                      description:
                        'Optional. Additional attribution text displayed in the card footer (e.g. domain name "developers.google.com" or author/org name).',
                      type: "string",
                    },
                    imageUrl: {
                      description:
                        "Optional. URL of an image preview thumbnail (must use an https:// URL).",
                      type: "string",
                    },
                    snippet: {
                      description:
                        "Optional. A short excerpt or snippet directly from the source. Displayed in the hovercard or footer. Plain text only. Maximum length is 1,000 characters.",
                      type: "string",
                    },
                    title: {
                      description:
                        'Required. Plaintext title of the source (e.g., "Google Workspace Developer Preview Program"). Markdown formatting is not supported in titles.',
                      type: "string",
                    },
                    url: {
                      description:
                        'Required. The URL of the cited resource (must be a valid http:// or https:// URL, e.g., "https://developers.google.com/workspace/preview").',
                      type: "string",
                    },
                  },
                  required: ["title", "url"],
                },
              },
              id: {
                description:
                  'Required. Unique identifier matching the `data-id` attribute in the `chat-citation` tag (e.g. wrapping cited text with `chat-citation` and attribute `data-id="ID"`) in `messageText`. Must consist only of ASCII letters, digits, underscores, or hyphens (1-63 characters). Must be unique among all citations in the message.',
                type: "string",
              },
            },
            required: ["id", "citedSources"],
          },
        },
        messageText: {
          description:
            'Required. The main content of the message. Formatting can be added using standard Markdown. The following formatting is supported: * **Bold:** `**text**` * **Italic:** `*text*` or `_text_` * **Strikethrough:** `~~text~~` * **Monospace:** `text` * **Monospace block:** ``` line 1 line 2 ``` * **Bulleted list:** * item 1 * item 2 * **Ordered list:** 1. item 1 2. item 2 * **Block quote:** `> quoted text` * **Hyperlink:** `[label](url)` * **Table:** Markdown pipe tables (up to 20 rows including the header and 10 columns; single-line cells with inline Markdown allowed, no raw HTML tags or lists inside cells). * **Mention user:** Use a self-closing HTML tag `chat-user` with attributes `data-email="user@example.com"` or `data-user="users/USER_ID"`. Prefer the `data-user` attribute with `USER_ID` if known and fall back to the data-email attribute with the user email otherwise. If you use the `data-user` attribute make sure to include the users/ prefix seen in other tool return values. Note: A maximum of 10 mentions are allowed per message. Mentioning all users (e.g., using `@all` or an HTML tag with `users/all`) is strictly prohibited. * **Custom emoji:** Use a self-closing HTML tag `chat-emoji` with attributes `data-custom-emoji="customEmojis/abc"` or `data-emoji-name=":xyz:"`. * **Citation:** Wrap the cited text in an HTML tag `chat-citation` with the `data-id` attribute matching the citation ID. If a `chat-citation` tag has a `data-id` that does not match any `Citation.id`, the tag is ignored and the wrapped text is rendered as plain text. Note: A maximum of 20 inline citations are allowed per message.',
          type: "string",
        },
        threadId: {
          description:
            "Optional. The ID of the thread (e.g., 'spaces/AAAA.../threads/BBBB...') to send the message to. If not set, the message will be sent to a new thread.",
          type: "string",
        },
      },
      required: ["conversationId", "messageText"],
    },
  },
  {
    localName: "google_chat_create_conversation",
    domain: "chat",
    googleTool: "create_conversation",
    v1Only: true,
    readOnly: false,
    title: "Chat create conversation",
    description:
      "Creates a Google Chat conversation (named space, direct message (DM), or group chat) with optional space description, history state, and external user access.\n\nPreconditions:\n\n- At least one of `displayName` or `members` must be provided.\n- If `displayName` is set (maximum 128 characters), a named space is created. In this case, `members` is optional and specifies initial members to add.\n- If `displayName` is not set, `members` must be provided: specifying 1 member creates a 1:1 direct message (DM); specifying 2 to 20 members creates a group chat.\n- A maximum of 20 unique members can be specified in `members`. Creating or finding a group chat (2 to 20 members with `displayName` unset) additionally requires the `https://www.googleapis.com/auth/chat.memberships` or `https://www.googleapis.com/auth/chat.memberships.readonly` scope to look up existing group chats.\n- `description` (maximum 4,096 characters) and `externalUserAllowed` are only supported when creating a named space (`displayName` is set); setting either on a DM or group chat returns `INVALID_ARGUMENT`.\n- `historyOn` sets whether message history is saved (`HISTORY_ON` when true, `HISTORY_OFF` when false) for a conversation that this call creates, and requires the `https://www.googleapis.com/auth/chat.spaces` scope. After the conversation is created, `historyOn` is applied via `UpdateSpace`, which fails if domain policy forces history on or off. `historyOn` never changes an existing conversation: if a DM or group chat with the same participants already exists and its history state does not match `historyOn`, the call returns `FAILED_PRECONDITION` with the existing conversation ID; retry without `historyOn` to get that conversation, or use `update_conversation` to change its history state. If the server answers `UNIMPLEMENTED` for `description`, `externalUserAllowed`, or `historyOn`, retry with only `displayName` and `members`.\n\nLimitations:\n\n- Creating a named space is not idempotent: retrying creates a duplicate space. Creating a 1:1 DM or group chat returns the existing conversation if one already exists with the exact same participants.\n- Spaces created by consumer accounts permit external users by default. When the caller is an enterprise user, members external to the caller's organization are only permitted in a named space when `externalUserAllowed` is true (and allowed by domain policy); otherwise external members are silently dropped.\n\nReturns the created or matched Conversation object containing the conversation ID (format: `spaces/{space}`).\n",
    inputSchema: {
      properties: {
        description: {
          description:
            "Optional. Description of the named space being created, at most 4,096 characters. Only supported when `displayName` is set (creating a `NAMED_SPACE`); must not be set when creating a `DIRECT_MESSAGE` or `GROUP_CHAT`.",
          type: "string",
        },
        displayName: {
          description:
            "Optional. Display name of the conversation, at most 128 characters. At least one of `displayName` or `members` must be provided. If set, a NAMED_SPACE will be created. If not set, members must be specified, and either a DIRECT_MESSAGE or a GROUP_CHAT will be created based on the number of members specified.",
          type: "string",
        },
        externalUserAllowed: {
          description:
            "Optional. Whether the created `NAMED_SPACE` allows external users (users outside the caller's organization). Defaults to `false`. Only supported when `displayName` is set (creating a `NAMED_SPACE`); must not be set to `true` when creating a `DIRECT_MESSAGE` or `GROUP_CHAT`. Setting this to `true` always requires user confirmation.",
          type: "boolean",
        },
        historyOn: {
          description:
            "Optional. Initial message history state for the conversation: `true` turns message history on (`HISTORY_ON`), and `false` turns message history off (`HISTORY_OFF`). When omitted, the workspace or conversation default history state is used.",
          type: "boolean",
        },
        members: {
          description:
            "Optional. List of email addresses to add to the conversation, excluding the caller. At least one of `displayName` or `members` must be provided. If only one member is specified, and `displayName` is not set, a DIRECT_MESSAGE will be created. If multiple members are specified and `displayName` is not set, a GROUP_CHAT will be created. If `displayName` is set, this field is optional, and a NAMED_SPACE will be created with these initial members added. When the caller is an enterprise user, members specified here that are external to the caller's organization will only be added to a NAMED_SPACE when `externalUserAllowed` is `true` (and permitted by domain policy); otherwise external members are silently dropped (i.e., they will not be added to the conversation). The maximum number of members allowed is 20. You can create the conversation and later add more members with the `add_membership` tool if needed.",
          type: "array",
          items: {
            type: "string",
          },
        },
      },
    },
  },
  {
    localName: "google_chat_add_reaction",
    domain: "chat",
    googleTool: "add_reaction",
    v1Only: true,
    readOnly: false,
    title: "Chat add reaction",
    description: "Adds a reaction to a Google Chat message.\n",
    inputSchema: {
      properties: {
        emoji: {
          description: "Required. The unicode string of the emoji to add.",
          type: "string",
        },
        messageId: {
          description:
            "Required. Resource name of the message. Format: spaces/{space}/messages/{message}",
          type: "string",
        },
      },
      required: ["messageId", "emoji"],
    },
  },
  {
    localName: "google_chat_list_memberships",
    domain: "chat",
    googleTool: "list_memberships",
    v1Only: false,
    readOnly: true,
    title: "Chat list memberships",
    description:
      "Lists memberships in a Google Chat conversation.\n\nReturns human and Chat app (`UserType.APP`) memberships in `memberships`, with Chat app display names hydrated when available. Chat app entries appear on the final page(s) after human/group pages complete, so callers looking for apps should follow `nextPageToken` until it is empty.\n\nDo not set `includeGroups` (field in development) unless explicitly instructed; when enabled and set to `true`, Google Group memberships are returned in `groupMemberships` (`groups/{group}`). If the server answers UNIMPLEMENTED, retry without `includeGroups`.\n\nRole mapping to Google Chat UI: `MANAGER` = Space Owner, `ASSISTANT_MANAGER` = Space Manager, `MEMBER` = Member.\n",
    inputSchema: {
      properties: {
        conversationId: {
          description:
            "Required. The ID of the conversation to list memberships for. Format: spaces/{space}",
          type: "string",
        },
        includeGroups: {
          description:
            "Optional. Field in development. Do not use unless explicitly instructed. When `true`, Google Group memberships in the conversation are also fetched and returned in `group_memberships`. Defaults to `false` (returning only human and app memberships in `memberships`).",
          type: "boolean",
        },
        membershipFilter: {
          description:
            "Optional. Specifies the subset of memberships to return. If unspecified, only JOINED memberships are returned.",
          type: "string",
          enum: ["MEMBERSHIP_FILTER_UNSPECIFIED", "JOINED_ONLY", "JOINED_AND_INVITED"],
        },
        pageSize: {
          description:
            "Optional. The maximum number of memberships to return. The service may return fewer than this value. If unspecified or set to a non-positive value, a default value of 20 is used. The maximum allowed value is 50. Note: Chat app (`UserType.APP`) memberships appear on the final page(s) after all human and group pages complete; paginate until `next_page_token` is empty when listing or locating apps.",
          type: "integer",
        },
        pageToken: {
          description:
            "Optional. A page token, received from a previous list_memberships call. Provide this to retrieve the subsequent page.",
          type: "string",
        },
      },
      required: ["conversationId"],
    },
  },
  {
    localName: "google_chat_add_membership",
    domain: "chat",
    googleTool: "add_membership",
    v1Only: true,
    readOnly: false,
    title: "Chat add membership",
    description:
      "Adds a human user or Google Group member to a Google Chat conversation.\n\nRequires `conversationId` (format: `spaces/{space}`) and exactly one of `memberEmail` (the email of the user to add) or `groupEmail` (the email of the Google Group to add; requires interactive user confirmation). If the server answers UNIMPLEMENTED for `groupEmail`, retry with `memberEmail`.\n\nReturns the created `Membership` object containing `state`, `role`, and `groupId` (format: `groups/{group}`, populated when adding a Google Group).\n",
    inputSchema: {
      properties: {
        appId: {
          description:
            "Optional. Field in development. Do not use unless explicitly instructed. Resource name of the Chat app to add to the conversation. Format: `users/{user}`. `users/me` and `users/app` are not supported. Requires interactive user confirmation, because the app can access messages in the conversation. Mutually exclusive with `member_email` and `group_email`.",
          type: "string",
        },
        conversationId: {
          description:
            "Required. The ID of the conversation to add the member to. Format: spaces/{space}",
          type: "string",
        },
        groupEmail: {
          description:
            "Optional. The email address of the Google Group to add to a named space. Supported only in named spaces (not DMs or group chats). Exactly one of `member_email` or `group_email` must be set.",
          type: "string",
        },
        memberEmail: {
          description:
            "Optional. The email address of the user to add as a member. Exactly one of `member_email` or `group_email` must be set.",
          type: "string",
        },
      },
      required: ["conversationId"],
    },
  },
  {
    localName: "google_chat_update_membership",
    domain: "chat",
    googleTool: "update_membership",
    v1Only: true,
    readOnly: false,
    title: "Chat update membership",
    description:
      "Updates a user's membership role in a Google Chat conversation.\n\nRequires `conversationId` (format: `spaces/{space}`), `memberEmail` (the email of the user whose role to update), and `role` (`MEMBER`, `ASSISTANT_MANAGER`, or `MANAGER`).\n\nRole mapping to Google Chat UI: `MANAGER` = Space Owner, `ASSISTANT_MANAGER` = Space Manager, `MEMBER` = Member.\n\nReturns the updated `Membership` object.\n",
    inputSchema: {
      properties: {
        conversationId: {
          description:
            "Required. The ID of the conversation to update the membership in. Format: spaces/{space}",
          type: "string",
        },
        memberEmail: {
          description: "Required. The email of the user whose role to update.",
          type: "string",
        },
        role: {
          description:
            "Optional. The role of the user to update to. If this field is not present, then the role is unchanged.",
          type: "string",
          enum: ["ROLE_UNSPECIFIED", "MEMBER", "MANAGER", "ASSISTANT_MANAGER"],
        },
      },
      required: ["conversationId", "memberEmail"],
    },
  },
  {
    localName: "google_chat_remove_membership",
    domain: "chat",
    googleTool: "remove_membership",
    v1Only: true,
    readOnly: false,
    title: "Chat remove membership",
    description:
      "Removes a human user or Chat app membership from a Google Chat conversation, or leaves the conversation as the calling user.\n\nRequires `conversationId` (format: `spaces/{space}`) and exactly one of:\n\n- `memberEmail`: The email address of a human member to remove.\n- `memberId`: A member resource name (`users/{user}` for a human or Chat app, or `users/me` to leave the conversation as the calling user). If the server answers UNIMPLEMENTED for `memberId`, retry with `memberEmail`.\n",
    inputSchema: {
      properties: {
        conversationId: {
          description:
            "Required. The ID of the conversation to remove the membership from. Format: spaces/{space}",
          type: "string",
        },
        memberEmail: {
          description:
            "Optional. The email of the member to remove. Exactly one of `member_email` or `member_id` must be set.",
          type: "string",
        },
        memberId: {
          description:
            "Optional. Resource name of the member to remove (`users/{user}` from `list_memberships`, including Chat apps with `UserType.APP` or users without a visible email) or `users/me` for the calling user to leave a space or space-backed group chat. `users/app` and `groups/{group}` are not supported. Exactly one of `member_email` or `member_id` must be set.",
          type: "string",
        },
      },
      required: ["conversationId"],
    },
  },
  {
    localName: "google_chat_mark_as_read",
    domain: "chat",
    googleTool: "mark_as_read",
    v1Only: false,
    readOnly: false,
    title: "Chat mark as read",
    description:
      "Marks Google Chat conversations and threads as read for the calling user.\n\nThe read state of the calling user for the provided conversation(s) and/or thread(s) is updated to the time of the latest message in the conversation or thread.\n\nPreconditions:\n\n- At least one of `conversationIds` (format: `spaces/{space}`) or `threadIds` (format: `spaces/{space}/threads/{thread}`) must be non-empty.\n- Supports bulk updates of up to 10 conversation IDs and 10 thread IDs per call.\n\nPartial Failure Model:\n\n- The request processes each conversation/thread independently and does not fail atomically.\n- The response contains `failedConversationReadStates` and `failedThreadReadStates` maps, where the map key is the 0-based index of the failed item from the request and the value is the error status.\n- Empty failure maps indicate all requested conversations/threads were marked as read successfully.\n",
    inputSchema: {
      properties: {
        conversationIds: {
          description:
            "Optional. The list of conversation IDs to update calling user's read state. At least one of `conversationIds` or `threadIds` must be provided. Supports bulk updates up to 10 entries. Format: spaces/{space}",
          type: "array",
          items: {
            type: "string",
          },
        },
        threadIds: {
          description:
            "Optional. The list of thread IDs to update calling user's read state. At least one of `conversationIds` or `threadIds` must be provided. Supports bulk updates up to 10 entries. Format: spaces/{space}/threads/{thread}",
          type: "array",
          items: {
            type: "string",
          },
        },
      },
    },
  },
  {
    localName: "google_chat_mark_as_unread",
    domain: "chat",
    googleTool: "mark_as_unread",
    v1Only: false,
    readOnly: false,
    title: "Chat mark as unread",
    description:
      "Marks a Google Chat conversation or thread as unread for the calling user.\n\nPreconditions:\n\n- Exactly one of `conversationId` (format: `spaces/{space}`) or `threadId` (format: `spaces/{space}/threads/{thread}`) must be provided.\n- `lastReadTime` is required: an ISO 8601 timestamp at which to mark the conversation or thread as unread.\n\nBehavior:\n\n- If `lastReadTime` is before the calling user's current read state timestamp, the read state is updated to this timestamp (marking subsequent messages unread).\n- If `lastReadTime` is at or after the current read state, the request is a no-op and returns successfully without modifying the read state.\n- Unlike `mark_as_read` (which supports bulk operations on lists of IDs), `mark_as_unread` operates on a single conversation or thread and returns an empty response upon success.\n",
    inputSchema: {
      properties: {
        conversationId: {
          description:
            "The conversation ID to mark as unread. Format: spaces/{space}. Only one of this field or threadId should be set.",
          type: "string",
        },
        lastReadTime: {
          description:
            "Required. The timestamp at which to mark the conversation or thread as unread. If the timestamp is before the calling user's current read state timestamp, the read state is updated to this timestamp. Otherwise, the request is a no-op and returns a successful response without modifying the read state.",
          type: "string",
        },
        threadId: {
          description:
            "The thread ID to mark as unread. Format: spaces/{space}/threads/{thread}. Only one of this field or conversationId should be set.",
          type: "string",
        },
      },
      required: ["lastReadTime"],
    },
  },
  {
    localName: "google_chat_update_notification_settings",
    domain: "chat",
    googleTool: "update_notification_settings",
    v1Only: false,
    readOnly: false,
    title: "Chat update notification settings",
    description:
      "Updates space notification preferences and mute state for a conversation (Google Chat space, group chat, or direct message), or thread follow state (`threadId` + `followState`) for a specific thread, to manage conversational noise and protect focus time.\n\nPreconditions:\n\n- Space mode: `conversationId` (`spaces/{space}`) is required, and at least one of `notificationSetting` or `muteSetting` must be provided (`threadId` and `followState` must be unset).\n- Thread mode: `threadId` (`spaces/{space}/threads/{thread}`) and `followState` (`FOLLOWED` or `NOT_FOLLOWED`) are required; `notificationSetting` and `muteSetting` must be unset. If `conversationId` is also provided, `threadId` must belong to it.\n\nSupported Notification Frequencies (`notificationSetting`):\n\n- `ALL`: Receive notifications for all messages.\n- `MAIN_CONVERSATIONS`: Receive notifications for main conversations only.\n- `FOR_YOU`: Receive notifications for mentions, @all, and followed threads (not supported in 1:1 direct messages).\n- `OFF`: Turn off all notifications.\n\nNote: 1:1 Direct Messages do not support `FOR_YOU`. Setting `FOR_YOU` on a 1:1 DM is invalid and will return an `INVALID_ARGUMENT` error.\n\nSupported Mute States (`muteSetting`):\n\n- `UNMUTED`: Unmute the conversation. Notifications are delivered according to `notificationSetting`.\n- `MUTED`: Mute the conversation. Suppresses all notifications regardless of `notificationSetting`.\n\nSupported Thread Follow States (`followState`):\n\n- `FOLLOWED`: Follow the thread and receive notifications for new replies.\n- `NOT_FOLLOWED`: Unfollow the thread and stop notifications for new replies.\n\nReturns the updated `SpaceNotificationSetting` object containing `notificationSetting` and `muteSetting` (in space mode) or `threadId` and `followState` (in thread mode).\n",
    inputSchema: {
      properties: {
        conversationId: {
          description:
            "Optional. Resource name of the conversation, format: spaces/{space}. Required when `thread_id` is not specified.",
          type: "string",
        },
        followState: {
          description: "Optional. Follow state to set for the thread specified by `thread_id`.",
          type: "string",
          enum: ["FOLLOW_STATE_UNSPECIFIED", "FOLLOWED", "NOT_FOLLOWED"],
        },
        muteSetting: {
          description: "Optional. Mute status for the space.",
          type: "string",
          enum: ["MUTE_SETTING_UNSPECIFIED", "UNMUTED", "MUTED"],
        },
        notificationSetting: {
          description: "Optional. Notification frequency preference for the space.",
          type: "string",
          enum: ["NOTIFICATION_SETTING_UNSPECIFIED", "ALL", "MAIN_CONVERSATIONS", "FOR_YOU", "OFF"],
        },
        threadId: {
          description:
            "Optional. Resource name of the thread, format: spaces/{space}/threads/{thread}. When set, updates the calling user's follow_state for the thread instead of space notification_setting or mute_setting.",
          type: "string",
        },
      },
    },
  },
  {
    localName: "google_chat_get_notification_settings",
    domain: "chat",
    googleTool: "get_notification_settings",
    v1Only: false,
    readOnly: true,
    title: "Chat get notification settings",
    description:
      "Retrieves space notification preferences and mute state for a conversation (Google Chat space, group chat, or direct message), or thread follow state when `threadId` is provided, for the authenticated user.\n\nPreconditions:\n\n- Space mode: `conversationId` is required (format: `spaces/{space}`) when `threadId` is not provided.\n- Thread mode: `threadId` (`spaces/{space}/threads/{thread}`) retrieves that thread's `followState` (`FOLLOWED` or `NOT_FOLLOWED`). If `conversationId` is also provided, `threadId` must belong to it.\n\nReturned Notification Frequencies (`notificationSetting`, space mode):\n\n- `ALL`: Notifications enabled for all messages.\n- `MAIN_CONVERSATIONS`: Notifications enabled for main conversations only.\n- `FOR_YOU`: Notifications enabled for @mentions, @all, and followed threads.\n- `OFF`: Notifications turned off.\n\nReturned Mute States (`muteSetting`, space mode):\n\n- `UNMUTED`: Space is not muted.\n- `MUTED`: Space is muted.\n\nReturned Thread Follow States (`followState`, thread mode):\n\n- `FOLLOWED`: User follows the thread and receives notifications for new replies.\n- `NOT_FOLLOWED`: User does not follow the thread.\n",
    inputSchema: {
      properties: {
        conversationId: {
          description:
            "Optional. Resource name of the conversation, format: spaces/{space}. Required when `thread_id` is not specified.",
          type: "string",
        },
        threadId: {
          description:
            "Optional. Resource name of the thread, format: spaces/{space}/threads/{thread}. When set, retrieves the calling user's thread follow state instead of space notification settings.",
          type: "string",
        },
      },
    },
  },
  {
    localName: "google_sheets_batch_clear_values",
    domain: "sheets",
    googleTool: "batch_clear_values",
    v1Only: false,
    readOnly: false,
    title: "Sheets batch clear values",
    description:
      'Clears one or more ranges of values from a spreadsheet.\n\nCorresponds to spreadsheets.values.batchClear in the REST API:\nhttps://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets.values/batchClear\n\nSchema:\n- `spreadsheetId` (string, required): The ID of the spreadsheet to update.\n- `ranges` (array of strings, required): The ranges to clear, in A1 notation or R1C1 notation (e.g. `["Sheet1!A1:B10", "Sheet1!D1:E10"]`).\n',
    inputSchema: {
      properties: {
        ranges: {
          description:
            "Required. The ranges to clear, in [A1 notation or R1C1 notation](https://developers.google.com/workspace/sheets/api/guides/concepts#cell).",
          type: "array",
          items: {
            type: "string",
          },
        },
        spreadsheetId: {
          description: "Required. The ID of the spreadsheet to update.",
          type: "string",
        },
      },
      required: ["spreadsheetId", "ranges"],
    },
  },
  {
    localName: "google_sheets_copy_sheet_to_another_spreadsheet",
    domain: "sheets",
    googleTool: "copy_sheet_to_another_spreadsheet",
    v1Only: false,
    readOnly: false,
    title: "Sheets copy sheet to another spreadsheet",
    description:
      "Copies a single sheet from a spreadsheet to another spreadsheet.\n\nCorresponds to spreadsheets.sheets.copyTo in the REST API:\nhttps://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets.sheets/copyTo\n\nSchema:\n- `spreadsheetId` (string, required): The ID of the spreadsheet containing the sheet to copy.\n- `sheetId` (integer, required): The ID of the sheet to copy.\n- `destinationSpreadsheetId` (string, required): The ID of the spreadsheet to copy the sheet to.\n",
    inputSchema: {
      properties: {
        destinationSpreadsheetId: {
          description: "Required. The ID of the spreadsheet to copy the sheet to.",
          type: "string",
        },
        sheetId: {
          description: "Required. The ID of the sheet to copy.",
          type: "integer",
        },
        spreadsheetId: {
          description: "Required. The ID of the spreadsheet containing the sheet to copy.",
          type: "string",
        },
      },
      required: ["spreadsheetId", "sheetId", "destinationSpreadsheetId"],
    },
  },
  {
    localName: "google_sheets_insert_dimension",
    domain: "sheets",
    googleTool: "insert_dimension",
    v1Only: false,
    readOnly: false,
    title: "Sheets insert dimension",
    description:
      'Inserts rows or columns in a sheet at a particular index.\n\nCorresponds to an InsertDimensionRequest in the spreadsheets.batchUpdate REST API:\nhttps://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets/request\n\nSchema:\n- `spreadsheetId` (string, required): The ID of the spreadsheet to update.\n- `sheetId` (integer, required): The ID of the sheet to insert into.\n- `dimension` (string, required): `"ROWS"` or `"COLUMNS"`.\n- `startIndex` (integer, required): The 0-based start index of the insertion (inclusive).\n- `endIndex` (integer, required): The 0-based end index of the insertion (exclusive).\n- `inheritFromBefore` (boolean, optional): Whether dimension properties should be extended from the dimensions before (`true`) or after (`false`).\n',
    inputSchema: {
      properties: {
        dimension: {
          description: "Required. The dimension to insert.",
          type: "string",
          enum: ["DIMENSION_UNSPECIFIED", "COLUMNS", "ROWS"],
        },
        endIndex: {
          description: "Required. The 0-based end index of the insertion (exclusive).",
          type: "integer",
        },
        inheritFromBefore: {
          description:
            "Whether dimension properties should be extended from the dimensions before or after the newly inserted dimensions. True to inherit from the dimensions before (in which case the start index must be greater than 0), and false to inherit from the dimensions after.",
          type: "boolean",
        },
        sheetId: {
          description: "Required. The ID of the sheet to insert into.",
          type: "integer",
        },
        spreadsheetId: {
          description: "Required. The ID of the spreadsheet to update.",
          type: "string",
        },
        startIndex: {
          description: "Required. The 0-based start index of the insertion (inclusive).",
          type: "integer",
        },
      },
      required: ["spreadsheetId", "sheetId", "dimension", "startIndex", "endIndex"],
    },
  },
  {
    localName: "google_sheets_update_formulas",
    domain: "sheets",
    googleTool: "update_formulas",
    v1Only: false,
    readOnly: false,
    title: "Sheets update formulas",
    description:
      'Sets formulas in a range of a spreadsheet.\n\nCorresponds to spreadsheets.values.update in the REST API:\nhttps://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets.values/update\n\nSchema:\n- `spreadsheetId` (string, required): The ID of the spreadsheet to update.\n- `range` (string, required): The A1 notation of the range to update formulas in (e.g. `"Sheet1!C1:C2"`).\n- `formulas` (array of arrays, required): 2D array of formula strings (e.g. `[["=A1+B1"], ["=A2+B2"]]`).\n',
    inputSchema: {
      properties: {
        formulas: {
          description:
            'Required. The formulas to write. This is a 2D array of arrays, the outer array representing all the rows and each inner array representing a row of cells. Each cell value should be a formula string starting with `=` (for example, `"=A1+B1"`). Null values will be skipped. To clear a cell, set its string value to an empty string.',
          type: "array",
          items: {
            type: "array",
            items: {
              type: "object",
            },
          },
        },
        range: {
          description:
            "Required. The [A1 notation](https://developers.google.com/workspace/sheets/api/guides/concepts) of the range to update formulas in.",
          type: "string",
        },
        spreadsheetId: {
          description: "Required. The ID of the spreadsheet to update.",
          type: "string",
        },
      },
      required: ["spreadsheetId", "range", "formulas"],
    },
  },
  {
    localName: "google_tasks_get_task",
    domain: "tasks",
    googleTool: "get_task",
    v1Only: false,
    readOnly: true,
    title: "Tasks get task",
    description:
      "Returns a single task by its ID.\n\nUse this tool to get the current state of a task whose ID is known. Unlike `list_tasks`, completed and deleted tasks are always returned (indicated by `completed` and `deleted`).\n",
    inputSchema: {
      properties: {
        taskId: {
          description: "Required. The ID of the task to return. Use `list_tasks` to find the ID.",
          type: "string",
        },
      },
      required: ["taskId"],
    },
  },
  {
    localName: "google_tasks_move_task",
    domain: "tasks",
    googleTool: "move_task",
    v1Only: false,
    readOnly: false,
    title: "Tasks move task",
    description:
      "Moves a task to another position in its task list, or to another task list.\n\nUse this tool when the user asks to reorder a task, put it first, last, or after another task, or move it to another list. Moving a task also moves its subtasks. A subtask stays under its parent task when it is reordered within its task list, and becomes a top-level task when it is moved to another task list. Moving a recurring task to another task list moves the whole recurrence series. The moved task keeps its `id`. Moving a shared task only changes the user's own task lists and isn't visible to other people. Deleted tasks can't be moved. Completed tasks can't be reordered; they can only be moved to another task list without `precedingTaskId`.\n",
    inputSchema: {
      properties: {
        destinationTaskListId: {
          description:
            'Optional. The ID of the task list to move the task to. Use `list_task_lists` to find the ID, or `"~default"` for the user\'s default task list. Omit to keep the task in its current task list and only change its position.',
          type: "string",
        },
        precedingTaskId: {
          description:
            "Optional. The ID of the task after which the moved task is placed. Must be an uncompleted task in the destination task list, at the same level as the moved task after the move: a subtask of the same parent task when reordering a subtask within its task list, otherwise a top-level task. Omit to move the task to the top of the list (or of the subtasks of its parent task). To move the task to the bottom, set this to the sibling with the highest `position`. To find it, list the tasks of the destination task list with `list_tasks` and follow `nextPageToken` until all pages are read.",
          type: "string",
        },
        taskId: {
          description: "Required. The ID of the task to move. Use `list_tasks` to find the ID.",
          type: "string",
        },
      },
      required: ["taskId"],
    },
  },
  {
    localName: "google_tasks_uncomplete_task",
    domain: "tasks",
    googleTool: "uncomplete_task",
    v1Only: false,
    readOnly: false,
    title: "Tasks uncomplete task",
    description:
      "Marks a completed task as uncompleted.\n\nUse this tool when the user asks to reopen a task or says that a task isn't done yet.\n",
    inputSchema: {
      properties: {
        taskId: {
          description:
            "Required. The ID of the completed task to uncomplete. Use `list_tasks` with `filter.state` set to `COMPLETED` to find the ID.",
          type: "string",
        },
      },
      required: ["taskId"],
    },
  },
  {
    localName: "google_tasks_undelete_task",
    domain: "tasks",
    googleTool: "undelete_task",
    v1Only: false,
    readOnly: false,
    title: "Tasks undelete task",
    description:
      "Restores a deleted task.\n\nUse this tool when the user asks to bring back a deleted task. Only tasks that are not shared can be restored, and a single occurrence of a recurring task cannot be restored if the whole recurrence series was deleted. Tasks of a deleted task list cannot be restored either. Restoring a task that is not deleted has no effect.\n",
    inputSchema: {
      properties: {
        taskId: {
          description:
            "Required. The ID of the deleted task to restore. Use `list_tasks` with `filter.includeDeleted` set to `true` to find the ID.",
          type: "string",
        },
      },
      required: ["taskId"],
    },
  },
  {
    localName: "google_slides_read_slide_page_thumbnail",
    domain: "slides",
    googleTool: "read_slide_page_thumbnail",
    v1Only: false,
    readOnly: true,
    title: "Slides read slide page thumbnail",
    description:
      "Reads a thumbnail representation of a single slide page in a presentation, returning the thumbnail image URL along with its width and height dimensions.\n\nCorresponds to [`presentations.pages.getThumbnail`](https://developers.google.com/workspace/slides/api/reference/rest/v1/presentations.pages/getThumbnail) in the REST API.\n",
    inputSchema: {
      properties: {
        pageId: {
          description: "Required. The ID of the slide page to retrieve a thumbnail for.",
          type: "string",
        },
        presentationId: {
          description:
            "Required. The ID of the presentation containing the page to retrieve a thumbnail for.",
          type: "string",
        },
        thumbnailProperties: {
          description: "Optional. The optional properties of the thumbnail image to be returned.",
          type: "object",
          properties: {
            mimeType: {
              description:
                "Optional. The optional mime type of the thumbnail image. If a mime type is not specified, the default mime type is PNG.",
              type: "string",
              enum: ["MIME_TYPE_UNSPECIFIED", "PNG"],
            },
            thumbnailSize: {
              description:
                "Optional. The optional thumbnail image size. If a thumbnail size is not specified, the server chooses a default size of the image.",
              type: "string",
              enum: ["THUMBNAIL_SIZE_UNSPECIFIED", "LARGE", "MEDIUM", "SMALL", "WIDTH2000_PX"],
            },
          },
        },
      },
      required: ["presentationId", "pageId"],
    },
  },
  {
    localName: "google_contacts_get_user_profile",
    domain: "contacts",
    googleTool: "get_user_profile",
    v1Only: true,
    readOnly: true,
    title: "Contacts get user profile",
    description: "Get profile info about yourself (name and email).",
    inputSchema: {
      properties: {},
    },
  },
  {
    localName: "google_contacts_search_directory_people",
    domain: "contacts",
    googleTool: "search_directory_people",
    v1Only: true,
    readOnly: true,
    title: "Contacts search directory people",
    description:
      "Search for people within your organization's Google Workspace directory. This feature is exclusively for Google Workspace accounts (used by businesses, schools, and other organizations) and is not available for personal Google accounts.\n\n**IMPORTANT RULES TO FOLLOW:**\n\n* If this tool returns multiple results, you should present the results to the user and prompt the user for clarification on which result to use before proceeding.\n\n* You are strictly forbidden from passing the output of this tool into another tool (e.g., sending an email, creating a draft, creating an event, etc.) without explicit user confirmation.\n\n* Even if only one person result is found, you must present the found person's details to the user and prompt the user to verify that this is the intended person before proceeding with further steps.\n\n* If this tool returns no results, fall back to using the `search_contacts` tool.\n",
    inputSchema: {
      properties: {
        pageSize: {
          description: "Page size. The default is 10 and the maximum allowed value is 500.",
          type: "integer",
        },
        pageToken: {
          description: "Page token.",
          type: "string",
        },
        query: {
          description: "Query string to search for.",
          type: "string",
        },
        sources: {
          description: "Directory sources to return. Defaults to DOMAIN_PROFILE if not set.",
          type: "array",
          items: {
            type: "string",
            enum: ["DOMAIN_PROFILE", "DOMAIN_CONTACT"],
          },
        },
      },
    },
  },
  {
    localName: "google_workspace_search_corpus",
    domain: "workspace",
    googleTool: "search_corpus",
    v1Only: false,
    readOnly: true,
    title: "Workspace search corpus",
    description:
      'Performs a search across multiple Workspace corpora (Drive, Gmail, Calendar, and Chat) based on the provided query.\n\nThis tool is a cross-corpus search tool that by default fans out to all supported corpora (Drive, Gmail, Calendar, and Chat). If the user\'s query does not specify a particular corpus (e.g., "where am i planning to go for my photography walks in june?"), you MUST call this cross-corpus "search_corpus" tool first, rather than calling specific tools like "list_events", "search_threads", "list_threads", or "search_files". If this tool returns no results, you can then fallback to these per-product (single-corpus) search tools.\n\nNote that if the user specifies a particular corpus in their query (e.g., "search for content in my email"), it is recommended to use a single-corpus tool, such as the GmailTool, for more focused results if available. However, this cross-corpus search tool will still function for those queries, and should be used if specific tools are not available.\n\nThis tool can filter results based on a query string. Pagination is not supported for cross-corpus search. Note that if a Gmail message contains attachments, they are not returned as a separate field; instead, attachment details will be included directly within the message\'s snippet.\n',
    inputSchema: {
      properties: {
        pageSize: {
          description:
            "Optional. Currently ignored. The server returns up to a server-defined number of results. Pagination isn't supported.",
          type: "integer",
        },
        pageToken: {
          description: "Optional. Currently ignored. Pagination isn't supported.",
          type: "string",
        },
        query: {
          description: "Required. The raw query string provided by the user.",
          type: "string",
        },
      },
      required: ["query"],
    },
  },
];
