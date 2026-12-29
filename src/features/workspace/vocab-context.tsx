"use client";

import { createContext, useContext } from "react";
import { NEUTRAL_UI_VOCAB, type UiVocab } from "@/lib/industry";

const VocabContext = createContext<UiVocab>(NEUTRAL_UI_VOCAB);

/** Wording of the active workspace's industry (image roles, local rules) for client components. */
export function VocabProvider({ value, children }: { value: UiVocab; children: React.ReactNode }) {
  return <VocabContext.Provider value={value}>{children}</VocabContext.Provider>;
}

export function useVocab(): UiVocab {
  return useContext(VocabContext);
}
