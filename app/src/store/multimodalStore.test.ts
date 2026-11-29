import { beforeEach, describe, expect, it } from 'vitest';
import {
  getImageAttachmentsDataBytes,
  useMultimodalStore,
} from './multimodalStore';

const first = { data: 'first', mimeType: 'image/jpeg' };
const second = { data: 'second', mimeType: 'image/jpeg' };

describe('multimodalStore region attachments', () => {
  beforeEach(() => {
    useMultimodalStore.getState().clearRegionImages();
    useMultimodalStore.getState().setRegionSelectionActive(false);
  });

  it('appends regions and removes only the requested attachment', () => {
    const store = useMultimodalStore.getState();
    store.setRegionSelectionActive(true);
    store.addRegionImage(first);
    store.addRegionImage(second);

    expect(useMultimodalStore.getState().regionImages).toEqual([first, second]);
    expect(useMultimodalStore.getState().isSelectingRegion).toBe(true);
    useMultimodalStore.getState().removeRegionImage(0);
    expect(useMultimodalStore.getState().regionImages).toEqual([second]);
  });

  it('reports the encoded payload size for request preflight checks', () => {
    expect(getImageAttachmentsDataBytes([first, second])).toBe(11);
  });
});
