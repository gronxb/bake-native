import type { NativeView } from '@bake-native/core';

export type CameraFacing = 'back' | 'front';
export type CameraPermissionStatus = 'granted' | 'denied' | 'undetermined';

export interface CameraPermissionEvent {
  granted: boolean;
  status: CameraPermissionStatus;
  canAskAgain: boolean;
}

export interface BarcodeScannedEvent {
  type: string;
  data: string;
}

export interface CameraReadyEvent {
  facing: CameraFacing;
}

export interface CameraErrorEvent {
  message: string;
}

/**
 * Native camera preview and QR/barcode scanner view: AVFoundation on iOS, Camera2 + ZXing on Android,
 * getUserMedia + BarcodeDetector on web.
 * @role region
 * @size css
 * @permission camera
 */
export interface CameraView extends NativeView {
  /**
   * Whether the camera capture session is running.
   * @default true
   */
  active?: boolean;
  /**
   * Camera lens facing direction.
   * @default 'back'
   */
  facing?: CameraFacing;
  /**
   * Request OS camera permission when undetermined.
   * @default false
   */
  requestPermission?: boolean;
  /** Emitted when camera permission status changes or is queried. */
  onPermission(event: CameraPermissionEvent): void;
  /** Emitted when a QR/barcode is decoded from the camera feed. */
  onBarcodeScanned(event: BarcodeScannedEvent): void;
  /** Emitted when the camera preview starts running. */
  onReady(event: CameraReadyEvent): void;
  /** Emitted when the camera session encounters an error. */
  onError(event: CameraErrorEvent): void;
}
