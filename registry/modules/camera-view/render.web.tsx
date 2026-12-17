import { useEffect, useRef } from 'react';
import type { ViewProps } from '@bake-native/react';
import type {
  BarcodeScannedEvent,
  CameraErrorEvent,
  CameraFacing,
  CameraPermissionEvent,
  CameraReadyEvent,
  CameraViewProps as CameraViewBaseProps,
} from './types';

export type CameraViewProps = ViewProps & CameraViewBaseProps;

const BARCODE_FORMAT_MAP: Record<string, string> = {
  qr: 'qr_code',
  qr_code: 'qr_code',
  ean13: 'ean_13',
  ean_13: 'ean_13',
  ean8: 'ean_8',
  ean_8: 'ean_8',
  code128: 'code_128',
  code_128: 'code_128',
  code39: 'code_39',
  code_39: 'code_39',
  pdf417: 'pdf417',
  aztec: 'aztec',
  datamatrix: 'data_matrix',
  data_matrix: 'data_matrix',
  upc_a: 'upc_a',
  upc_e: 'upc_e',
};

export function mapFacingToMode(facing?: CameraFacing): 'user' | 'environment' {
  return facing === 'front' ? 'user' : 'environment';
}

export function normalizeBarcodeFormats(barcodeTypes?: readonly string[]): string[] {
  if (!barcodeTypes || barcodeTypes.length === 0) return ['qr_code'];
  const out: string[] = [];
  for (const raw of barcodeTypes) {
    const mapped = BARCODE_FORMAT_MAP[String(raw).trim().toLowerCase()];
    if (mapped && !out.includes(mapped)) out.push(mapped);
  }
  return out.length > 0 ? out : ['qr_code'];
}

export interface WebCameraSessionOptions {
  active: boolean;
  facing: CameraFacing;
  barcodeTypes?: readonly string[];
  getVideoElement: () => {
    srcObject: unknown;
    readyState: number;
    play: () => Promise<unknown>;
  } | null;
  mediaDevices?: {
    getUserMedia?: (constraints: MediaStreamConstraints) => Promise<MediaStream>;
  } | null;
  BarcodeDetectorCtor?: new (opts: { formats: string[] }) => {
    detect: (el: unknown) => Promise<Array<{ rawValue?: unknown; format?: unknown }>>;
  };
  onBarcodeScanned?: (event: BarcodeScannedEvent) => void;
  onError?: (event: CameraErrorEvent) => void;
  onPermissionChange?: (event: CameraPermissionEvent) => void;
  onReady?: (event: CameraReadyEvent) => void;
}

/**
 * Starts a web camera preview/scanning session and returns a cleanup function.
 * Separated from React wiring so lifecycle and fail-closed error paths are directly unit-testable.
 */
export function startWebCameraSession(opts: WebCameraSessionOptions): () => void {
  if (!opts.active) {
    return () => {};
  }
  if (!opts.mediaDevices?.getUserMedia) {
    opts.onPermissionChange?.({ granted: false, status: 'denied', canAskAgain: false });
    opts.onError?.({ message: 'Camera API is unavailable in this environment' });
    return () => {};
  }

  let cancelled = false;
  let stream: MediaStream | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;
  const formats = normalizeBarcodeFormats(opts.barcodeTypes);

  opts.mediaDevices
    .getUserMedia({ video: { facingMode: mapFacingToMode(opts.facing) } })
    .then((media) => {
      if (cancelled) {
        for (const track of media.getTracks()) track.stop();
        return;
      }
      stream = media;
      opts.onPermissionChange?.({ granted: true, status: 'granted', canAskAgain: true });
      const el = opts.getVideoElement();
      if (el) {
        el.srcObject = media;
        void Promise.resolve(el.play()).catch(() => undefined);
      }
      opts.onReady?.({ facing: opts.facing });
      if (typeof opts.BarcodeDetectorCtor === 'function') {
        let detector: { detect: (el: unknown) => Promise<Array<{ rawValue?: unknown; format?: unknown }>> } | null =
          null;
        try {
          detector = new opts.BarcodeDetectorCtor({ formats });
        } catch {
          // Browser does not support one of the requested barcode formats; keep video preview active.
        }
        if (detector) {
          timer = setInterval(async () => {
            const currentEl = opts.getVideoElement();
            if (!currentEl || currentEl.readyState < 2) return;
            try {
              const codes = await detector.detect(currentEl);
              if (Array.isArray(codes) && codes.length > 0 && typeof codes[0]?.rawValue === 'string') {
                const format = typeof codes[0].format === 'string' && codes[0].format !== 'qr_code'
                  ? codes[0].format
                  : 'qr';
                opts.onBarcodeScanned?.({ type: format, data: codes[0].rawValue });
              }
            } catch {
              // Ignore transient frame decode errors.
            }
          }, 300);
        }
      }
    })
    .catch((err) => {
      if (!cancelled) {
        opts.onPermissionChange?.({ granted: false, status: 'denied', canAskAgain: false });
        opts.onError?.({ message: err instanceof Error ? err.message : 'Camera access denied' });
      }
    });

  return () => {
    cancelled = true;
    if (timer) clearInterval(timer);
    if (stream) {
      for (const track of stream.getTracks()) track.stop();
      stream = null;
    }
    const el = opts.getVideoElement();
    if (el && el.srcObject) {
      el.srcObject = null;
    }
  };
}

/**
 * Web implementation of `CameraView` using `navigator.mediaDevices.getUserMedia`
 * and `BarcodeDetector` (when supported by the browser).
 */
export function CameraView({
  active = true,
  barcodeTypes,
  facing = 'back',
  onBarcodeScanned,
  onError,
  onPermissionChange,
  onReady,
  testID,
}: CameraViewProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const onScanRef = useRef(onBarcodeScanned);
  const onPermRef = useRef(onPermissionChange);
  const onReadyRef = useRef(onReady);
  const onErrorRef = useRef(onError);
  onScanRef.current = onBarcodeScanned;
  onPermRef.current = onPermissionChange;
  onReadyRef.current = onReady;
  onErrorRef.current = onError;

  const barcodeTypesKey = barcodeTypes ? barcodeTypes.join(',') : '';

  useEffect(() => {
    return startWebCameraSession({
      active,
      facing,
      barcodeTypes,
      getVideoElement: () => videoRef.current,
      mediaDevices: typeof navigator !== 'undefined' ? navigator.mediaDevices : null,
      BarcodeDetectorCtor: (globalThis as Record<string, any>).BarcodeDetector,
      onBarcodeScanned: (ev) => onScanRef.current?.(ev),
      onError: (ev) => onErrorRef.current?.(ev),
      onPermissionChange: (ev) => onPermRef.current?.(ev),
      onReady: (ev) => onReadyRef.current?.(ev),
    });
  }, [active, facing, barcodeTypesKey]);

  return (
    <video
      autoPlay
      data-testid={testID}
      muted
      playsInline
      ref={videoRef}
      style={{
        position: 'absolute',
        inset: 0,
        width: '100%',
        height: '100%',
        objectFit: 'cover',
        backgroundColor: '#000000',
      }}
    />
  );
}
