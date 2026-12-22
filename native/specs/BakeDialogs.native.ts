import type { NativeModule } from '@bake-native/core';

/**
 * The system dialogs behind `alert()`, `confirm()` and `prompt()` on native targets (packages/core/src/dialogs.js):
 * `UIAlertController` (iOS), `NSAlert` (macOS), `AlertDialog` (Android), `MessageBox` / `TaskDialogIndirect` (Windows).
 * Built into every host. Apps call the globals, which queue the calls so one dialog shows at a time.
 * @throws E_UNAVAILABLE there is no window to present the dialog from
 */
export interface BakeDialogs extends NativeModule {
  /** Shows `message` with an OK button; resolves when the dialog closes. */
  alert(message: string): Promise<void>;
  /** Shows `message` with OK and Cancel; true for OK, false for Cancel or a dismissal (back, Escape, a tap outside). */
  confirm(message: string): Promise<boolean>;
  /** Shows `message` with a text field pre-filled with `defaultValue`, OK and Cancel; entered string for OK, null for Cancel or dismissal. */
  prompt(message: string, defaultValue?: string): Promise<string | null>;
  /** Shows a structured multi-button alert (JSON `{ title, message, buttons, cancelable }`); resolves the pressed button index or `-1` on dismissal. */
  showAlert(payloadJson: string, dialogId?: string): Promise<number>;
  /** Whether this document currently has a presenter. */
  canPresentAlert(): boolean;
  /** Cancel only this presentation, including a pending UI task. */
  dismissAlert(dialogId: string): void;
}
