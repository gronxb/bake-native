// Methods shared by native element and media refs. The host collects capture
// requests during dispatch and sends them with the event result.
export function createElementMethods(signalSession, captured, queueCapture) {
  return {
    nodeType: 1,
    setPointerCapture(pointerId) {
      captured.set(pointerId, this.id);
      if (signalSession) signalSession.capturedPointers.set(pointerId, this.id);
      queueCapture([this.id, pointerId, 1]);
    },
    releasePointerCapture(pointerId) {
      if (captured.get(pointerId) === this.id) captured.delete(pointerId);
      if (signalSession && signalSession.capturedPointers.get(pointerId) === this.id)
        signalSession.capturedPointers.delete(pointerId);
      queueCapture([this.id, pointerId, 0]);
    },
    hasPointerCapture(pointerId) {
      return captured.get(pointerId) === this.id;
    },
    scrollTo(xOrOpts, y) {
      if (!signalSession) return;
      if (xOrOpts && typeof xOrOpts === 'object') {
        signalSession.scrollTo(this.id, xOrOpts.left ?? 0, xOrOpts.top ?? 0, xOrOpts.behavior === 'smooth');
      } else {
        signalSession.scrollTo(this.id, Number(xOrOpts) || 0, Number(y) || 0, false);
      }
    },
    scrollIntoView(arg) {
      if (!signalSession) return;
      signalSession.scrollIntoView(this.id, arg);
    },
    get value() {
      if (Object.prototype.hasOwnProperty.call(this, '__bakeExpandoValue')) return this.__bakeExpandoValue;
      if (signalSession) return signalSession.getControlValue(this.id);
      return undefined;
    },
    set value(v) {
      if (signalSession && signalSession.setControlValue(this.id, v)) {
        return;
      }
      this.__bakeExpandoValue = v;
    },
  };
}
