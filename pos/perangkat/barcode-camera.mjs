import { scanFeedback } from "../ui/barcode-field.mjs";
// Read the middle of each frame locally; a lookup never sends images to the server.
export async function cameraDecoder() {
  const {
    BinaryBitmap,
    HybridBinarizer,
    HTMLCanvasElementLuminanceSource,
    Code128Reader,
    EAN13Reader,
    EAN8Reader,
    Code39Reader,
    ITFReader,
  } = await import("../vendor/barcode-reader.mjs");
  const readers = [
    new Code128Reader(),
    new EAN13Reader(),
    new EAN8Reader(),
    new Code39Reader(),
    new ITFReader(),
  ];
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw Error("Kamera tidak dapat membaca gambar pada perangkat ini.");
  return (video) => {
    if (video.readyState < 2 || !video.videoWidth) return;
    const width = Math.min(1200, video.videoWidth);
    const sourceHeight = Math.min(video.videoHeight, Math.round(video.videoWidth * 0.35));
    const height = Math.max(1, Math.round((sourceHeight * width) / video.videoWidth));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    ctx.drawImage(
      video,
      0,
      (video.videoHeight - sourceHeight) / 2,
      video.videoWidth,
      sourceHeight,
      0,
      0,
      width,
      height,
    );
    const image = new BinaryBitmap(
      new HybridBinarizer(new HTMLCanvasElementLuminanceSource(canvas)),
    );
    for (const reader of readers) {
      try {
        return reader.decode(image).getText();
      } catch (error) {
        // A frame with no readable barcode is normal while positioning the label.
        if (
          !["NotFoundException", "ChecksumException", "FormatException"].includes(
            error.getKind?.() || error.name,
          )
        )
          throw error;
      }
    }
  };
}

// Shared by item lookup and wholesale. Only read a frame while this dialog is open.
export function bindBarcodeCamera(d, { camera, preview, status, onCode, onStart }) {
  const video = preview.querySelector("video");
  let stream,
    timer,
    generation = 0;
  const stop = () => {
    generation++;
    clearTimeout(timer);
    stream?.getTracks().forEach((track) => track.stop());
    stream = null;
    video.srcObject = null;
    preview.hidden = true;
    camera.disabled = false;
    camera.title = "Aktifkan kamera";
  };
  const start = async () => {
    stop();
    const token = generation;
    onStart?.();
    scanFeedback(status, "Menyiapkan kamera…");
    camera.disabled = true;
    try {
      const media = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: "environment" },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
      });
      if (token !== generation || !d.open) {
        media.getTracks().forEach((t) => t.stop());
        return;
      }
      stream = media;
      video.srcObject = media;
      preview.hidden = false;
      const decode = await cameraDecoder();
      if (token !== generation || !d.open) return;
      await video.play();
      if (token !== generation || !d.open) return;
      camera.disabled = false;
      camera.textContent = "Matikan";
      camera.title = "Matikan kamera";
      scanFeedback(status, "Sejajarkan barcode dengan garis di tengah.");
      const next = () => {
        if (token !== generation || !d.open) return;
        try {
          const code = decode(video);
          if (code) {
            stop();
            camera.textContent = "Pindai";
            scanFeedback(status, "");
            onCode(code);
          } else timer = setTimeout(next, 200);
        } catch {
          stop();
          camera.textContent = "Ulangi";
          scanFeedback(
            status,
            "Kamera tidak dapat membaca gambar. Coba lagi atau masukkan kode.",
            "error",
          );
        }
      };
      next();
    } catch (error) {
      if (token !== generation) return;
      stop();
      camera.textContent = "Ulangi";
      scanFeedback(
        status,
        error.name === "NotAllowedError"
          ? "Akses kamera belum diizinkan. Izinkan kamera atau masukkan kode."
          : "Kamera tidak tersedia. Gunakan scanner atau masukkan kode.",
        "error",
      );
    }
  };
  camera.onclick = () => {
    if (!stream) return start();
    stop();
    camera.textContent = "Kamera";
    scanFeedback(status, "");
  };
  const suspend = () => {
    stop();
    camera.textContent = "Kamera";
    scanFeedback(status, "");
  };
  const onVisibility = () => {
    if (document.hidden) suspend();
  };
  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("pagehide", suspend);
  d.addEventListener(
    "close",
    () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", suspend);
    },
    { once: true },
  );
  if (!navigator.mediaDevices?.getUserMedia) camera.hidden = true;
  return { start, stop };
}
