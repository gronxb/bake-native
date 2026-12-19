import { useEffect, useRef, useState } from 'react';
import { Modal, Text, View } from '@bake-native/react';

type DialogHandle = HTMLDialogElement & {
  requestClose?: (returnValue?: string) => void;
};

function formatRect(el: HTMLElement | null): string {
  if (!el) return '0x0@0,0';
  const r = el.getBoundingClientRect();
  return `${Math.round(r.width)}x${Math.round(r.height)}@${Math.round(r.x)},${Math.round(r.y)}`;
}

function MeasureButton({ label, measure }: { label: string; measure: () => void }) {
  const [down, setDown] = useState(0);
  const [up, setUp] = useState(0);
  return (
    <>
      <button
        className="action secondary measure-action"
        onPointerDown={(event) => setDown(Math.round(event.currentTarget.getBoundingClientRect().height))}
        onPointerUp={(event) => setUp(Math.round(event.currentTarget.getBoundingClientRect().height))}
        onClick={measure}
      >
        {label}
      </button>
      <p className="status">{`${label} heights ${down}/${up}`}</p>
    </>
  );
}

// HTMLDialogElement.showModal(), close(), requestClose(), cancel/close events and <dialog open>
// sheet separation (tests/e2e/modal-dialog). A modal opened via showModal() matches :modal (full
// viewport width/height, inert page behind it, close requests fire cancel before close), while a
// <dialog open> stays a content-sized sheet.
export default function App() {
  const fullRef = useRef<DialogHandle | null>(null);
  const topProbeRef = useRef<HTMLParagraphElement | null>(null);
  const sheetRef = useRef<DialogHandle | null>(null);

  const [pageTaps, setPageTaps] = useState(0);
  const [paintHit, setPaintHit] = useState('none');
  const [blockCancel, setBlockCancel] = useState(false);
  const blockCancelRef = useRef(blockCancel);
  blockCancelRef.current = blockCancel;

  const [modalOpen, setModalOpen] = useState(false);
  const [modalReturn, setModalReturn] = useState('none');
  const [note, setNote] = useState('');
  const [draft, setDraft] = useState('');
  const [modalCancels, setModalCancels] = useState(0);
  const [fullFrame, setFullFrame] = useState('0x0@0,0');
  const [fullSafeTop, setFullSafeTop] = useState(0);

  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheetCloses, setSheetCloses] = useState(0);
  const [sheetFrame, setSheetFrame] = useState('0x0@0,0');

  // React Native's Modal: Android's back reaches onRequestClose. The first request is kept open,
  // as an app asking to confirm would; the second hides it.
  const [rnOpen, setRnOpen] = useState(false);
  const [rnRequests, setRnRequests] = useState(0);
  const requestCloseRn = () => {
    const n = rnRequests + 1;
    setRnRequests(n);
    if (n % 2 === 0) setRnOpen(false);
  };

  const measureFull = () => {
    const dlg = fullRef.current;
    if (!dlg) return;
    const dr = dlg.getBoundingClientRect();
    setFullFrame(`${Math.round(dr.width)}x${Math.round(dr.height)}@${Math.round(dr.x)},${Math.round(dr.y)}`);
    const probe = topProbeRef.current;
    if (probe) {
      const pr = probe.getBoundingClientRect();
      setFullSafeTop(Math.max(0, Math.round(pr.top - dr.top)));
    }
  };

  const measureSheet = () => {
    setSheetFrame(formatRect(sheetRef.current));
  };

  useEffect(() => {
    const full = fullRef.current;
    if (!full) return;
    const onCancel = (e: Event) => {
      setModalCancels((n) => n + 1);
      if (blockCancelRef.current) {
        e.preventDefault();
      }
    };
    const onClose = () => {
      setModalOpen(false);
      const rv = full.returnValue;
      setModalReturn(rv ? rv : 'none');
    };
    full.addEventListener('cancel', onCancel);
    full.addEventListener('close', onClose);
    return () => {
      full.removeEventListener('cancel', onCancel);
      full.removeEventListener('close', onClose);
    };
  }, []);

  useEffect(() => {
    const sheet = sheetRef.current;
    if (!sheet) return;
    const onClose = () => {
      setSheetOpen(false);
      setSheetCloses((n) => n + 1);
    };
    sheet.addEventListener('close', onClose);
    return () => {
      sheet.removeEventListener('close', onClose);
    };
  }, []);

  useEffect(() => {
    if (!modalOpen) return;
    measureFull();
    const id = setTimeout(measureFull, 50);
    return () => clearTimeout(id);
  }, [modalOpen]);

  useEffect(() => {
    if (!sheetOpen) return;
    measureSheet();
    const id = setTimeout(measureSheet, 50);
    return () => clearTimeout(id);
  }, [sheetOpen]);

  const openFullModal = () => {
    setDraft(note);
    fullRef.current?.showModal();
    setModalOpen(true);
    measureFull();
  };

  const requestCloseFull = () => {
    fullRef.current?.requestClose?.('requested');
  };

  const closeFull = () => {
    setNote(draft);
    fullRef.current?.close('done');
  };

  const closeSheet = () => {
    setSheetOpen(false);
    setSheetCloses((n) => n + 1);
  };

  return (
    <div className="page">
      <h1 className="title">Modal dialog</h1>
      <button className="action secondary" onClick={() => setPageTaps((n) => n + 1)}>
        Page tap
      </button>
      <p className="status">{`page taps: ${pageTaps}`}</p>
      <button className="action secondary" aria-pressed={blockCancel} onClick={() => setBlockCancel((b) => !b)}>
        {blockCancel ? 'Block cancel: on' : 'Block cancel: off'}
      </button>
      <button className="action" onClick={openFullModal}>
        Open full modal
      </button>
      <button className="action" onClick={() => setSheetOpen(true)}>
        Open sheet
      </button>
      <p className="status">{`modal status: ${modalOpen ? 'open' : 'closed'}`}</p>
      <p className="status">{`modal return: ${modalReturn}`}</p>
      <p className="status">{`Saved note: ${note || 'none'}`}</p>
      <p className="status">{`modal cancels: ${modalCancels}`}</p>
      <p className="status">{`sheet status: ${sheetOpen ? 'open' : 'closed'}`}</p>
      <p className="status">{`sheet closes: ${sheetCloses}`}</p>
      <p className="status">{`full frame: ${fullFrame}`}</p>
      <p className="status">{`sheet frame: ${sheetFrame}`}</p>
      <button className="action" onClick={() => setRnOpen(true)}>
        Open RN modal
      </button>
      <p className="status">{`rn modal requests: ${rnRequests}`}</p>
      <section className="paint-stage" aria-label="Paint order stage">
        <button type="button" className="paint-abs" onClick={() => setPaintHit('abs')} aria-label="Absolute layer" />
        <div className="paint-wrap">
          <button
            type="button"
            className="paint-inner"
            onClick={() => setPaintHit('inner')}
            aria-label="Nested relative"
          >
            Nested relative
          </button>
        </div>
      </section>
      <p className="status" role="status">{`Paint hit: ${paintHit}`}</p>

      <Modal visible={rnOpen} onRequestClose={requestCloseRn}>
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 }}>
          <Text>RN modal open</Text>
          <Text testID="rn-requests">{`rn modal requests: ${rnRequests}`}</Text>
        </View>
      </Modal>

      <dialog ref={fullRef} className="full-modal">
        <div className="full-inner">
          <p ref={topProbeRef} className="modal-title">
            Full modal open
          </p>
          <p className="modal-info" data-testid="full-rect">
            {`full frame: ${fullFrame}`}
          </p>
          <p className="modal-info" data-testid="full-safe-top">
            {`safe top: ${fullSafeTop}`}
          </p>
          <p className="modal-info" data-testid="modal-cancels">
            {`modal cancels: ${modalCancels}`}
          </p>
          <MeasureButton label="Measure full" measure={measureFull} />
          <input
            className="modal-note"
            aria-label="Modal note"
            placeholder="Modal note"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
          />
          <button className="action modal-close" onClick={closeFull}>
            Close full
          </button>
          <button className="action secondary" aria-pressed={blockCancel} onClick={() => setBlockCancel((b) => !b)}>
            {blockCancel ? 'Modal block cancel: on' : 'Modal block cancel: off'}
          </button>
          <button className="action secondary" onClick={requestCloseFull}>
            Request close
          </button>
        </div>
      </dialog>

      <dialog ref={sheetRef} open={sheetOpen} className="sheet-dialog">
        <div className="sheet-inner">
          <p className="sheet-title">Sheet dialog open</p>
          <p className="status" data-testid="sheet-rect">
            {`sheet frame: ${sheetFrame}`}
          </p>
          <MeasureButton label="Measure sheet" measure={measureSheet} />
          <button className="action" onClick={closeSheet}>
            Close sheet
          </button>
        </div>
      </dialog>
    </div>
  );
}
