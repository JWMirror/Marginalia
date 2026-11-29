import { create } from 'zustand';

export interface ImageAttachment {
  data: string;
  mimeType: string;
}

// Keep enough headroom for the prompt and JSON envelope under Anthropic's
// 32 MB Messages API request limit. The screenshot renderer already limits
// each image to 2048 px on its longest side.
export const MAX_PENDING_REGION_IMAGES = 100;
export const MAX_PENDING_REGION_IMAGE_DATA_BYTES = 16 * 1024 * 1024;

export function getImageAttachmentDataBytes(image: ImageAttachment): number {
  // Base64 is ASCII, so its string length is the byte size sent in JSON.
  return image.data.length;
}

export function getImageAttachmentsDataBytes(images: ImageAttachment[]): number {
  return images.reduce((total, image) => total + getImageAttachmentDataBytes(image), 0);
}

interface MultimodalState {
  isSelectingRegion: boolean;
  regionImages: ImageAttachment[];
  regionError: string | null;
  setRegionSelectionActive: (active: boolean) => void;
  addRegionImage: (image: ImageAttachment) => void;
  removeRegionImage: (index: number) => void;
  clearRegionImages: () => void;
  setRegionError: (error: string | null) => void;
}

export const useMultimodalStore = create<MultimodalState>((set) => ({
  isSelectingRegion: false,
  regionImages: [],
  regionError: null,
  setRegionSelectionActive: (active) =>
    set({ isSelectingRegion: active, ...(active ? { regionError: null } : {}) }),
  addRegionImage: (image) =>
    set((state) => ({
      regionImages: [...state.regionImages, image],
      regionError: null,
    })),
  removeRegionImage: (index) =>
    set((state) => ({
      regionImages: state.regionImages.filter((_, imageIndex) => imageIndex !== index),
      regionError: null,
    })),
  clearRegionImages: () => set({ regionImages: [], regionError: null }),
  setRegionError: (error) => set({ regionError: error }),
}));
