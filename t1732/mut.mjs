// node mut.mjs <name>: one wrong change of the repair. The tests must see each.
import { readFileSync as r, writeFileSync as w } from 'node:fs';
const c='native/jsi/bake_jsi_c.cpp',g='native/jsi/bake_jsi_gate.h';
const all={
 nested:[g,'return calls_ == 1 && !closed_;','return calls_ >= 1 && !closed_;'],
 closed:[g,'return calls_ == 1 && !closed_;','return calls_ == 1;'],
 firsterror:[c,'kMaxMicrotaskErrors = 100','kMaxMicrotaskErrors = 1'],
 silent:[c,'      return;\n    } catch (const std::exception &e) {\n      reportUncaught(rt, e.what());','      return;\n    } catch (const std::exception &e) {\n'],
 bundle:[c,'  if (code != 0) runMicrotasks(rt);\n',''],
 bundleanswer:[c,'    if (rt->gate.runsMicrotasks()) rt->hermes->drainMicrotasks();\n','    runMicrotasks(rt);\n'],
 bundlecheck:[c,'    if (rt->gate.runsMicrotasks()) rt->hermes->drainMicrotasks();\n','    rt->hermes->drainMicrotasks();\n'],
 none:[c,'    reportUncaught(rt, nullptr);\n  }\n  runMicrotasks(rt);\n','    reportUncaught(rt, nullptr);\n  }\n'],
 media:[c,'runScript(rt, [](auto &bridge) { bridge.dispatchHostEvent("__bakeMedia", nullptr); });','try { rt->bridge->dispatchHostEvent("__bakeMedia", nullptr); } catch (...) { reportUncaught(rt, "x"); }'],
};
const [f,a,b]=all[process.argv[2]];const s=r(f,'utf8');if(s.split(a).length!==2)throw Error('not found once: '+process.argv[2]);w(f,s.replace(a,()=>b));
