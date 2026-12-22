import { create } from "zustand";

type UiLayout = {
  hudHeight: number;
  navHeight: number;
  setHudHeight: (h: number) => void;
  setNavHeight: (h: number) => void;
};

export const useUiLayout = create<UiLayout>()((set) => ({
  hudHeight: 112,
  navHeight: 68,
  setHudHeight: (h) => set((s) => (Math.abs(s.hudHeight - h) < 1 ? s : { hudHeight: h })),
  setNavHeight: (h) => set((s) => (Math.abs(s.navHeight - h) < 1 ? s : { navHeight: h })),
}));
