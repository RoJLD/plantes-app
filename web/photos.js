// The browser's side of follow-up photos (SPEC §2 #6): the rear camera (getUserMedia), a frame captured in the box the
// page shows (the previous photo's frame, so the same shot lines up), and any image resized to about 1000 px on its
// long side, as JPEG, before it is sent. The arithmetic is logic.js's (fitSize, coverCrop), tested there; this file
// needs a browser and a camera, so it is checked by a browser run (the file path) and on the phone (the camera).
import { coverCrop, fitSize } from './logic.js';

const QUALITY = 0.85;

/** Whether the page may ask for the camera: the API exists and the page is a secure context (https, localhost). */
export const cameraAvailable = () => Boolean(window.isSecureContext && navigator.mediaDevices && navigator.mediaDevices.getUserMedia);

/** Starts the rear camera in `video`; answers the function that stops it. */
export async function startCamera(video) {
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1920 } },
    audio: false,
  });
  video.srcObject = stream;
  try {
    await video.play();
  } catch {
    /* autoplay of a muted inline video is allowed; play() may still reject while the dialog opens */
  }
  return () => {
    for (const t of stream.getTracks()) t.stop();
    video.srcObject = null;
  };
}

function jpeg(canvas) {
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('image non encodée'))), 'image/jpeg', QUALITY));
}

function draw(src, sx, sy, sw, sh) {
  const size = fitSize(sw, sh);
  const canvas = document.createElement('canvas');
  canvas.width = size.w;
  canvas.height = size.h;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, sx, sy, sw, sh, 0, 0, size.w, size.h);
  return jpeg(canvas);
}

/** The camera's current frame, cropped to the box of ratio `aspect` the page shows it in, resized, as a JPEG Blob. */
export function captureFrame(video, aspect) {
  const c = coverCrop(video.videoWidth, video.videoHeight, aspect);
  return draw(video, c.sx, c.sy, c.sw, c.sh);
}

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('image illisible'));
    };
    img.src = url;
  });
}

/** An image file (the file input, or the phone's camera app) turned upright, resized, as a JPEG Blob. */
export async function resizeFile(file) {
  let src;
  try {
    src = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    src = await loadImage(file);
  }
  const w = src.naturalWidth || src.width;
  const h = src.naturalHeight || src.height;
  return draw(src, 0, 0, w, h);
}
