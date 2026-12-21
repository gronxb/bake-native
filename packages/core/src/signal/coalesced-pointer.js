// The native byte payload holds only the earlier clientX, clientY, timeStamp
// triples. The ordinary event always carries the last point, even on hosts
// without history. Materialize the list only when a listener asks for it.
function moveSamples(event, bytes) {
  const samples = [];
  if (bytes) {
    const data = new Float64Array(bytes.buffer);
    for (let i = 0; i < data.length; i += 3) {
      samples.push(sample(event, data[i], data[i + 1], data[i + 2]));
    }
  }
  samples.push(sample(event, event.clientX, event.clientY, event.timeStamp));
  return samples;
}

function emptySamples() {
  return [];
}

function sample(event, clientX, clientY, timeStamp) {
  return {
    type: event.type,
    target: event.target,
    pointerId: event.pointerId,
    pointerType: event.pointerType,
    isPrimary: event.isPrimary,
    button: event.button,
    buttons: event.buttons,
    clientX,
    clientY,
    timeStamp,
    x: clientX,
    y: clientY,
    pageX: clientX + (event.pageX - event.clientX),
    pageY: clientY + (event.pageY - event.clientY),
    bubbles: false,
    cancelable: false,
    getCoalescedEvents: emptySamples,
  };
}

export function pointerFields(type, { coalesced, ...fields }) {
  // A contact going down or up is the primary button on touch hosts.
  if ((type === 'pointerdown' || type === 'pointerup') && fields.button === undefined) fields.button = 0;
  fields.getCoalescedEvents = function () {
    return this.type === 'pointermove' ? moveSamples(this, coalesced) : [];
  };
  return fields;
}
