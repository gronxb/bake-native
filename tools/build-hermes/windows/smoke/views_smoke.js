// Bundle side of views_smoke.cpp: a native view's commands through the generated JSI glue
// (VideoViewJSI.h over BakeNativeViews.h). Each result is posted as `<label> <outcome>`.
function report(label, p) {
  p.then(
    (v) => __host.post('ok', label + ' ' + String(v)),
    (e) => __host.post('err', label + ' ' + e.code + ' ' + e.message),
  );
}
var v = __bnViews.Video;
report('play', v.play(7));
report('seek', v.seek(7, 2.5));
report('seek-bad', v.seek(7, 'x'));
report('no-node', v.pause('a'));
report('pause', v.pause(7));
report('dropped', v.seek(8, 1));
