import { Schema } from 'effect';

export const MODE_IDS = ['chat', 'agent'] as const;
export type Mode = (typeof MODE_IDS)[number];

const ModeSchema = Schema.Literals(MODE_IDS);

export const NOTIFICATION_TYPES = ['error', 'warning', 'info', 'success'] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

const NotificationTypeSchema = Schema.Literals(NOTIFICATION_TYPES);

export const ToolDefinition = Schema.Struct({
  type: Schema.Literal('function'),
  function: Schema.Struct({
    name: Schema.String,
    description: Schema.String,
    parameters: Schema.Unknown, // JSON Schema
  }),
});
export type ToolDefinition = Schema.Schema.Type<typeof ToolDefinition>;

export const ToolCall = Schema.Struct({
  id: Schema.String,
  type: Schema.Literal('function'),
  function: Schema.Struct({
    name: Schema.String,
    arguments: Schema.String,
  }),
});
export type ToolCall = Schema.Schema.Type<typeof ToolCall>;

export const ToolExecuteItem = Schema.Struct({
  id: Schema.optional(Schema.String),
  name: Schema.String,
  arguments: Schema.Unknown,
});
export type ToolExecuteItem = Schema.Schema.Type<typeof ToolExecuteItem>;

export const ToolExecuteRequest = Schema.Array(ToolExecuteItem);
export type ToolExecuteRequest = Schema.Schema.Type<typeof ToolExecuteRequest>;

export const ToolExecuteResponse = Schema.Array(
  Schema.Struct({
    id: Schema.optional(Schema.String),
    result: Schema.optional(Schema.Unknown),
    error: Schema.optional(Schema.Unknown),
  }),
);
export type ToolExecuteResponse = Schema.Schema.Type<typeof ToolExecuteResponse>;

export const Model = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  color: Schema.String,
});
export type Model = Schema.Schema.Type<typeof Model>;

export const Attachment = Schema.Struct({
  id: Schema.String,
  type: Schema.Literal('image'),
  url: Schema.String,
  name: Schema.String,
});
export type Attachment = Schema.Schema.Type<typeof Attachment>;

export const Instruction = Schema.Struct({ systemPrompt: Schema.String });
export type Instruction = Schema.Schema.Type<typeof Instruction>;

export const Personalisation = Schema.Struct({
  userName: Schema.String,
  userOccupation: Schema.Array(Schema.String),
  assistantTraits: Schema.Array(Schema.String),
  additionalContext: Schema.String,
});
export type Personalisation = Schema.Schema.Type<typeof Personalisation>;

export const GlobalSetting = Schema.Struct({
  apiKey: Schema.String,
  baseUrl: Schema.String,
  model: Schema.String,
  mode: ModeSchema,
  theme: Schema.Literals(['dark', 'light']),
  enterToSend: Schema.Boolean,
  expandCodeblock: Schema.Boolean,
  showSuggestions: Schema.Boolean,
  saveAfterEditing: Schema.Boolean,
  instruction: Instruction,
  personalisation: Personalisation,
  disabledModels: Schema.Array(Schema.String),
  toolsUrl: Schema.optional(Schema.String),
  disabledTools: Schema.Array(Schema.String),
});
export type GlobalSetting = Schema.Schema.Type<typeof GlobalSetting>;

const ThreadSetting = Schema.Struct({
  general: Schema.Struct({
    model: Schema.optional(Schema.String),
    overrideInstruction: Schema.optional(Schema.Boolean),
    overridePersonalisation: Schema.optional(Schema.Boolean),
  }),
  instruction: Instruction,
  personalisation: Personalisation,
});

export const ThreadMetadata = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  mode: ModeSchema,
  activeMessageId: Schema.optional(Schema.String),
  archived: Schema.optional(Schema.Boolean),
  createdAt: Schema.Number,
  updatedAt: Schema.Number,
});
export type ThreadMetadata = Schema.Schema.Type<typeof ThreadMetadata>;

export const ThreadMessage = Schema.Struct({
  id: Schema.String,
  role: Schema.Literals(['system', 'user', 'assistant', 'tool']),
  content: Schema.String,
  attachments: Schema.optional(Schema.Array(Attachment)),
  timestamp: Schema.Number,
  parentId: Schema.optional(Schema.String),
  childrenIds: Schema.optional(Schema.Array(Schema.String)),
  isError: Schema.optional(Schema.Boolean),
  toolCalls: Schema.optional(Schema.Array(ToolCall)),
  toolCallId: Schema.optional(Schema.String),
});
export type ThreadMessage = Schema.Schema.Type<typeof ThreadMessage>;

export const ThreadHeader = ThreadMetadata.pipe(Schema.fieldsAssign(ThreadSetting.fields));
export type ThreadHeader = Schema.Schema.Type<typeof ThreadHeader>;

export const Thread = ThreadHeader.pipe(
  Schema.fieldsAssign({
    messages: Schema.Record(Schema.String, ThreadMessage),
  }),
);
export type Thread = Schema.Schema.Type<typeof Thread>;

const ConfirmState = Schema.Struct({
  isOpen: Schema.Boolean,
  id: Schema.optional(Schema.String),
  title: Schema.String,
  message: Schema.String,
  confirmLabel: Schema.optional(Schema.String),
  variant: Schema.optional(Schema.Literals(['danger'])),
});
type ConfirmState = Schema.Schema.Type<typeof ConfirmState>;
export type ConfirmOptions = Omit<ConfirmState, 'isOpen' | 'id'> & { readonly onConfirm: () => void };

export const Notification = Schema.Struct({
  id: Schema.String,
  type: NotificationTypeSchema,
  message: Schema.String,
  timestamp: Schema.Number,
});
export type Notification = Schema.Schema.Type<typeof Notification>;

export const AppStoreState = Schema.Struct({
  activeThreadId: Schema.NullOr(Schema.String),
  settings: GlobalSetting,
  availableModels: Schema.Array(Model),
  availableTools: Schema.Array(ToolDefinition),
  pinnedThreadIds: Schema.Array(Schema.String),
  backgroundThreadIds: Schema.Array(Schema.String),
});
export type AppStoreState = Schema.Schema.Type<typeof AppStoreState>;

export const AppRuntimeState = AppStoreState.pipe(
  Schema.fieldsAssign({
    threads: Schema.Record(Schema.String, ThreadMetadata),
    activeThread: Schema.NullOr(Thread),
    streamingContent: Schema.Record(Schema.String, Schema.String),
    isSidebarOpen: Schema.Boolean,
    isSettingOpen: Schema.Boolean,
    confirm: ConfirmState,
    notifications: Schema.Array(Notification),
    initializationError: Schema.optional(Schema.String),
  }),
);
export type AppRuntimeState = Schema.Schema.Type<typeof AppRuntimeState>;
