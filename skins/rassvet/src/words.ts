import type { ResolvedChatLabels } from "@ykurilov/agent-chat-react";
import { useChatLabels } from "@ykurilov/agent-chat-react";
import type { RassvetWords } from "@ykurilov/rassvet";
import { useMemo } from "react";

/**
 * Словарь SDK → надписи деталей «Рассвета». Перечислены надписи деталей, которые скин показывает. Состояние агента
 * вслух (`agent*`) ведёт слой поведения через `announcement`.
 */
export function useRassvetWords(): RassvetWords {
  const labels = useChatLabels();
  return useMemo(() => ({ chat: chatWords(labels), controls: controlsWords(labels), lists: listsWords(labels) }), [labels]);
}

function chatWords(labels: ResolvedChatLabels): NonNullable<RassvetWords["chat"]> {
  const { model, reasoning, image, file, levels, done } = labels.composerSettings;
  const { parts, notices } = labels;
  // Надписи плашек в словаре стоят в середине фразы, у детали — отдельной строкой.
  const alone = (words: string) => capitalized(words, labels.locale ?? "ru");
  return {
    message: labels.composerLabel,
    send: labels.send,
    stop: labels.stop,
    listen: labels.voiceStart,
    stopListening: labels.voiceStop,
    cancelListening: labels.voiceStop,
    micConnects: labels.voiceConnecting,
    micListens: parts.voiceListening,
    micStops: parts.voiceStopping,
    micTidies: labels.voicePolishing,
    addPicture: image,
    pictures: image,
    addFile: file,
    files: file,
    remove: parts.remove,
    removeFile: parts.removeFile,
    removePicture: parts.removeFile,
    dropHere: parts.dropHere,
    loadsFile: parts.fileLoading,
    notLoaded: parts.fileNotLoaded,
    size: parts.fileSize,
    download: parts.download,
    downloadFile: parts.downloadFile,
    loadShare: labels.uploadProgress.label,
    loaded: labels.uploadProgress.percent,
    retryFile: labels.uploadRetry.label,
    open: labels.images.open,
    openPicture: (name) => `${labels.images.open}: ${name}`,
    messageVersions: parts.messageVersions,
    replyVersions: parts.answerVersions,
    previousVersion: labels.previousBranch,
    nextVersion: labels.nextBranch,
    versionAt: labels.branchPosition,
    editMessage: labels.editMessage,
    messageEdit: labels.editMessage,
    messageText: labels.editMessage,
    writeMessage: labels.composerPlaceholder,
    editHint: parts.editHint,
    writeSomething: parts.editEmpty,
    cancel: labels.cancelEdit,
    save: labels.saveEdit,
    answeredByMessage: labels.widgets.answeredByMessage,
    answerNotSent: labels.widgets.answerFailed,
    questionClosed: parts.questionClosed,
    model,
    levels: reasoning,
    modelAndLevels: `${model}, ${reasoning}`,
    ...(levels["off"] && { withoutLevels: `${reasoning}: ${levels["off"]}` }),
    chooseModel: parts.modelChoose,
    loadsModels: parts.modelsLoading,
    noModels: labels.modelMenuFailed,
    close: labels.viewer.close,
    copy: labels.copyAnswer,
    copied: labels.copied,
    edit: labels.editAnswer,
    retry: labels.retry,
    again: labels.regenerate,
    reconnects: labels.reconnecting,
    offline: labels.connectionLost,
    waitsForFiles: labels.sendAfterUpload.waiting,
    sendsWhenLoaded: labels.sendAfterUpload.waiting,
    sendsItself: labels.sendAfterUpload.waiting,
    dontSend: labels.sendAfterUpload.cancel,
    agentWants: labels.approvalRequested,
    waitsForDecision: labels.approvalWaiting,
    turnEnds: labels.approvalWaitingForTurn,
    sendsDecision: parts.decisionSending,
    decisionNotSent: labels.approvalFailed,
    allow: labels.approvalAllow,
    deny: labels.approvalDeny,
    allowAlways: labels.approvalAlways,
    allowed: labels.approvalAllowedMark,
    allowedAlways: labels.approvalAlwaysMark,
    denied: labels.approvalDeniedMark,
    details: parts.actionDetails,
    emptyDetail: parts.actionDetailEmpty,
    showWhole: parts.showWhole,
    foldBack: parts.foldBack,
    taskDone: alone(notices.taskDone),
    taskFailed: alone(notices.taskFailed),
    taskCanceled: alone(notices.taskCanceled),
    taskInterrupted: alone(notices.taskInterrupted),
    taskTimedOut: alone(notices.taskTimedOut),
    taskWaits: alone(notices.taskAwaitingApproval),
    agentFirst: alone(notices.conversationStarted),
    done,
    notDone: parts.stepFailed,
    todoDone: parts.todoDone,
    todoLeft: parts.todoLeft,
    table: parts.table,
    writesTable: parts.tableWriting,
    code: parts.code,
    writesCode: parts.codeWriting,
    copyCode: labels.copyCode,
    foreignPicture: parts.foreignImage,
    showPicture: parts.foreignImageShow,
    pictureFailed: labels.images.failed,
    notDrawn: `${labels.images.failed}.`,
    drawingStopped: labels.images.stopped,
    drawingStoppedLine: labels.images.stopped,
    // Имя рисуемой картинки уже говорит, что она рисуется.
    drawing: (name) => name,
  };
}

function controlsWords(labels: ResolvedChatLabels): NonNullable<RassvetWords["controls"]> {
  const locale = labels.locale ?? "ru";
  const format = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(locale, { ...options, timeZone: "UTC" });
  const month = format({ month: "long" });
  const weekday = format({ weekday: "short" });
  const day = format({ weekday: "long", day: "numeric", month: "long" });
  return {
    close: labels.viewer.close,
    keep: labels.chatListDeleteCancel,
    remove: labels.chatListDelete,
    earlier: labels.parts.calendarEarlier,
    later: labels.parts.calendarLater,
    months: Array.from({ length: 12 }, (_, index) => capitalized(month.format(Date.UTC(2024, index, 1)), locale)),
    // 1 января 2024 года — понедельник.
    weekdays: Array.from({ length: 7 }, (_, index) => weekday.format(Date.UTC(2024, 0, 1 + index))),
    day: (date) => day.format(new Date(`${date}T00:00Z`)),
  };
}

const capitalized = (word: string, locale: string) => word.charAt(0).toLocaleUpperCase(locale) + word.slice(1);

function listsWords(labels: ResolvedChatLabels): NonNullable<RassvetWords["lists"]> {
  const { close, previous, next, fit } = labels.viewer;
  return { close, previous, next, showWhole: fit, copied: labels.copied, keep: labels.chatListDeleteCancel, remove: labels.chatListDelete };
}
