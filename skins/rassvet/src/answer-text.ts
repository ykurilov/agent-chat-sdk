import { createContext, useContext, useLayoutEffect } from "react";

/** Слова ответа объявляют о себе сообщению: по пропсам скина не понять, есть ли в ответе текст. */
export const AnswerText = createContext<((delta: 1 | -1) => void) | undefined>(undefined);

export function useAnnouncedText(text: string) {
  const announce = useContext(AnswerText);
  const written = text.trim() !== "";
  useLayoutEffect(() => {
    if (!written || !announce) return;
    announce(1);
    return () => announce(-1);
  }, [written, announce]);
}
