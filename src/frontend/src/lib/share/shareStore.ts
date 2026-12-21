import { create } from "zustand";
import type { ShareDoc } from "./shareApi";

interface ShareState {
  docs: ShareDoc[] | null;
  open: (docs: ShareDoc[]) => void;
  close: () => void;
}

export const useShareStore = create<ShareState>((set) => ({
  docs: null,
  open: (docs) => set({ docs }),
  close: () => set({ docs: null }),
}));

/** Opens the one Share dialog for a document, or several at once. */
export const openShare = (docs: ShareDoc | ShareDoc[]) =>
  useShareStore.getState().open(Array.isArray(docs) ? docs : [docs]);
