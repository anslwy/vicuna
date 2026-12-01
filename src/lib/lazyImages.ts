// Long sessions load with `chats_get {lazyImages: true}`: every stored picture
// arrives as a reference (`vicuna-img:<hash>`) instead of its bytes, and the
// window fetches each one only when it is drawn. References are safe to save
// back (the server swaps them for the stored bytes), but never go to a model.

import { invokeOrBridge } from "$lib/bridge";
import { isImageRef } from "$lib/imageRefs";

export { isImageRef, modelImages, IMAGE_REF_PREFIX } from "$lib/imageRefs";

const cache = new Map<string, Promise<string>>();

/** The picture behind `src`: data URLs pass through, references are fetched
 *  once per window (a failed fetch is retried on the next draw). */
export function resolveImage(chatId: string | null | undefined, src: string): Promise<string> {
  if (!isImageRef(src) || !chatId) return Promise.resolve(src);
  let p = cache.get(src);
  if (!p) {
    p = invokeOrBridge<string>("chat_image", { id: chatId, ref: src }).catch((e) => {
      cache.delete(src);
      throw e;
    });
    cache.set(src, p);
  }
  return p;
}
