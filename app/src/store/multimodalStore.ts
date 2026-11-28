import { create } from 'zustand';

export interface ImageAttachment {
  data: string;
  mimeType: string;
}

interface MultimodalState {
  isSelectingRegion: boolean;
  regionImage: ImageAttachment | null;
  regionError: string | null;
  setRegionSelectionActive: (active: boolean) => void;
  setRegionImage: (image: ImageAttachment) => void;
  clearRegionImage: () => void;
  setRegionError: (error: string | null) => void;
}

export const useMultimodalStore = create<MultimodalState>((set) => ({
  isSelectingRegion: false,
  regionImage: null,
  regionError: null,
  setRegionSelectionActive: (active) =>
    set({ isSelectingRegion: active, ...(active ? { regionError: null } : {}) }),
  setRegionImage: (image) =>
    set({ regionImage: image, isSelectingRegion: false, regionError: null }),
  clearRegionImage: () => set({ regionImage: null }),
  setRegionError: (error) => set({ regionError: error }),
}));
