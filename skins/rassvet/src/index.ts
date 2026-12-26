import type { ChatListSkin, ChatSkin, MemorySkin } from "@ykurilov/agent-chat-react";
import type { AgentPanelSkin } from "@ykurilov/agent-chat-react/panel";
import { RassvetAgentMessage, RassvetAnswerTextEditor } from "./agent-message";
import { RassvetAgentText, rassvetDemoColors, rassvetDiagramColors } from "./agent-text";
import { RassvetChatList, RassvetChatWorkspace } from "./chat-list";
import { RassvetComposer } from "./composer";
import { RassvetChatNotFound, RassvetLayout } from "./layout";
import { RassvetAgentVideo, RassvetGeneratedImages, RassvetMediaViewer } from "./media";
import { RassvetMemoryConfirm, RassvetMemoryGroup, RassvetMemoryMerge, RassvetMemoryNoteEditor, RassvetMemoryNoteRow, RassvetMemoryScreen } from "./memory";
import {
  RassvetAgentNotice,
  RassvetChatClosedNotice,
  RassvetCompactionDivider,
  RassvetConnectionNotice,
  RassvetErrorNotice,
  RassvetServiceLine,
  RassvetSpendingNotice,
  RassvetStaffMessage,
  RassvetTaskCard,
} from "./notices";
import { RassvetAgentPanel, RassvetAgentPanelLauncher } from "./panel";
import { RassvetBranchSwitcher, RassvetMessageEditor, RassvetUserMessage } from "./user-message";
import { RassvetSuggestedReplies, RassvetWidget } from "./widgets";
import { RassvetHelperCallRow, RassvetReasoning, RassvetToolCallGroup, RassvetToolCallRow, RassvetWorkSteps } from "./work";

/** Скин чата в дизайн-системе «Рассвет»: детали `@ykurilov/rassvet`, недостающее — простые временные части. Только светлый. */
export const rassvetSkin: ChatSkin & ChatListSkin & AgentPanelSkin = {
  Layout: RassvetLayout,
  UserMessage: RassvetUserMessage,
  BranchSwitcher: RassvetBranchSwitcher,
  MessageEditor: RassvetMessageEditor,
  AnswerTextEditor: RassvetAnswerTextEditor,
  AgentMessage: RassvetAgentMessage,
  AgentText: RassvetAgentText,
  Reasoning: RassvetReasoning,
  WorkSteps: RassvetWorkSteps,
  ToolCallRow: RassvetToolCallRow,
  ToolCallGroup: RassvetToolCallGroup,
  HelperCallRow: RassvetHelperCallRow,
  TaskCard: RassvetTaskCard,
  AgentNoticeView: RassvetAgentNotice,
  StaffMessage: RassvetStaffMessage,
  ServiceLine: RassvetServiceLine,
  CompactionDivider: RassvetCompactionDivider,
  ConnectionNotice: RassvetConnectionNotice,
  ErrorNotice: RassvetErrorNotice,
  SpendingNotice: RassvetSpendingNotice,
  ChatClosedNotice: RassvetChatClosedNotice,
  ChatNotFound: RassvetChatNotFound,
  Composer: RassvetComposer,
  steering: true,
  Widget: RassvetWidget,
  SuggestedReplies: RassvetSuggestedReplies,
  GeneratedImages: RassvetGeneratedImages,
  AgentVideo: RassvetAgentVideo,
  MediaViewer: RassvetMediaViewer,
  diagramColors: rassvetDiagramColors,
  demoColors: rassvetDemoColors,
  ChatWorkspace: RassvetChatWorkspace,
  ChatList: RassvetChatList,
  AgentPanelLauncher: RassvetAgentPanelLauncher,
  AgentPanel: RassvetAgentPanel,
};

/** Скин экрана памяти: отдельно от `rassvetSkin`, для `AgentMemory`. */
export const rassvetMemorySkin: MemorySkin = {
  MemoryScreen: RassvetMemoryScreen,
  MemoryGroup: RassvetMemoryGroup,
  MemoryNoteRow: RassvetMemoryNoteRow,
  MemoryNoteEditor: RassvetMemoryNoteEditor,
  MemoryMerge: RassvetMemoryMerge,
  MemoryConfirm: RassvetMemoryConfirm,
};
