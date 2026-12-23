// What each bundler writes for `export function add(a, b) { return a + b; }` as a UMD (or global)
// library, unchanged. Used by umd-wrappers.test.ts and packages/cli/test/umd-wrappers-build.test.ts.

/** Work in an engine without `self` and `window`. */
export const RUNS: Record<string, string> = {
  // rollup 2.0.6
  'rollup-2.0': `(function (global, factory) {
	typeof exports === 'object' && typeof module !== 'undefined' ? factory(exports) :
	typeof define === 'function' && define.amd ? define(['exports'], factory) :
	(global = global || self, factory(global.lib = {}));
}(this, (function (exports) { 'use strict';

	function add(a, b) { return a + b; }

	exports.add = add;

	Object.defineProperty(exports, '__esModule', { value: true });

})));
`,
  // rollup 4.40.0
  'rollup-4': `(function (global, factory) {
	typeof exports === 'object' && typeof module !== 'undefined' ? factory(exports) :
	typeof define === 'function' && define.amd ? define(['exports'], factory) :
	(global = typeof globalThis !== 'undefined' ? globalThis : global || self, factory(global.lib = {}));
})(this, (function (exports) { 'use strict';

	function add(a, b) { return a + b; }

	exports.add = add;

}));
`,
  // webpack 5.98.0, globalObject: typeof self !== 'undefined' ? self : this
  'webpack-this': `(function webpackUniversalModuleDefinition(root, factory) {
	if(typeof exports === 'object' && typeof module === 'object')
		module.exports = factory();
	else if(typeof define === 'function' && define.amd)
		define([], factory);
	else if(typeof exports === 'object')
		exports["lib"] = factory();
	else
		root["lib"] = factory();
})(typeof self !== 'undefined' ? self : this, () => {
return /******/ (() => { // webpackBootstrap
/******/ 	"use strict";
/******/ 	// The require scope
/******/ 	var __webpack_require__ = {};
/******/ 	
/************************************************************************/
/******/ 	/* webpack/runtime/define property getters */
/******/ 	(() => {
/******/ 		// define getter functions for harmony exports
/******/ 		__webpack_require__.d = (exports, definition) => {
/******/ 			for(var key in definition) {
/******/ 				if(__webpack_require__.o(definition, key) && !__webpack_require__.o(exports, key)) {
/******/ 					Object.defineProperty(exports, key, { enumerable: true, get: definition[key] });
/******/ 				}
/******/ 			}
/******/ 		};
/******/ 	})();
/******/ 	
/******/ 	/* webpack/runtime/hasOwnProperty shorthand */
/******/ 	(() => {
/******/ 		__webpack_require__.o = (obj, prop) => (Object.prototype.hasOwnProperty.call(obj, prop))
/******/ 	})();
/******/ 	
/******/ 	/* webpack/runtime/make namespace object */
/******/ 	(() => {
/******/ 		// define __esModule on exports
/******/ 		__webpack_require__.r = (exports) => {
/******/ 			if(typeof Symbol !== 'undefined' && Symbol.toStringTag) {
/******/ 				Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' });
/******/ 			}
/******/ 			Object.defineProperty(exports, '__esModule', { value: true });
/******/ 		};
/******/ 	})();
/******/ 	
/************************************************************************/
var __webpack_exports__ = {};
__webpack_require__.r(__webpack_exports__);
/* harmony export */ __webpack_require__.d(__webpack_exports__, {
/* harmony export */   add: () => (/* binding */ add)
/* harmony export */ });
function add(a, b) { return a + b; }

/******/ 	return __webpack_exports__;
/******/ })()
;
});`,
  // typescript 5.8.3, module: umd
  typescript: `(function (factory) {
    if (typeof module === "object" && typeof module.exports === "object") {
        var v = factory(require, exports);
        if (v !== undefined) module.exports = v;
    }
    else if (typeof define === "function" && define.amd) {
        define(["require", "exports"], factory);
    }
})(function (require, exports) {
    "use strict";
    Object.defineProperty(exports, "__esModule", { value: true });
    exports.add = add;
    function add(a, b) { return a + b; }
});
`,
  // esbuild 0.25.2, format: iife
  esbuild: `var lib = (() => {
  var __defProp = Object.defineProperty;
  var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
  var __getOwnPropNames = Object.getOwnPropertyNames;
  var __hasOwnProp = Object.prototype.hasOwnProperty;
  var __export = (target, all) => {
    for (var name in all)
      __defProp(target, name, { get: all[name], enumerable: true });
  };
  var __copyProps = (to, from, except, desc) => {
    if (from && typeof from === "object" || typeof from === "function") {
      for (let key of __getOwnPropNames(from))
        if (!__hasOwnProp.call(to, key) && key !== except)
          __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
    }
    return to;
  };
  var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

  // src/index.js
  var index_exports = {};
  __export(index_exports, {
    add: () => add
  });
  function add(a, b) {
    return a + b;
  }
  return __toCommonJS(index_exports);
})();
`,
  // dayjs 1.11.13, dayjs.min.js: its wrapper around a smaller library
  dayjs: `!function(t,e){"object"==typeof exports&&"undefined"!=typeof module?module.exports=e():"function"==typeof define&&define.amd?define(e):(t="undefined"!=typeof globalThis?globalThis:t||self).dayjs=e()}(this,(function(){"use strict";return{add:function(t,e){return t+e}}}));`,
  // Lookups of the global object that packages write themselves.
  'if-else': `var root;
if (typeof globalThis !== 'undefined') root = globalThis;
else if (typeof window !== 'undefined') root = window;
else root = self;
module.exports = root;`,
  'early-return': `function root() {
  if (typeof globalThis === 'object') return globalThis;
  return self;
}
module.exports = root();`,
  and: `module.exports = (typeof globalThis !== 'undefined' && globalThis) || self;`,
  // lodash 4.17.21, lodash.js
  lodash: `var freeGlobal = typeof global == 'object' && global && global.Object === Object && global;
var freeSelf = typeof self == 'object' && self && self.Object === Object && self;
var root = freeGlobal || freeSelf || Function('return this')();
module.exports = root;`,
};

/** Read `self` when they load, and fail without it. */
export const FAILS: Record<string, string> = {
  // webpack 5.98.0, target: web
  'webpack-web': `(function webpackUniversalModuleDefinition(root, factory) {
	if(typeof exports === 'object' && typeof module === 'object')
		module.exports = factory();
	else if(typeof define === 'function' && define.amd)
		define([], factory);
	else if(typeof exports === 'object')
		exports["lib"] = factory();
	else
		root["lib"] = factory();
})(self, () => {
return /******/ (() => { // webpackBootstrap
/******/ 	"use strict";
/******/ 	// The require scope
/******/ 	var __webpack_require__ = {};
/******/ 	
/************************************************************************/
/******/ 	/* webpack/runtime/define property getters */
/******/ 	(() => {
/******/ 		// define getter functions for harmony exports
/******/ 		__webpack_require__.d = (exports, definition) => {
/******/ 			for(var key in definition) {
/******/ 				if(__webpack_require__.o(definition, key) && !__webpack_require__.o(exports, key)) {
/******/ 					Object.defineProperty(exports, key, { enumerable: true, get: definition[key] });
/******/ 				}
/******/ 			}
/******/ 		};
/******/ 	})();
/******/ 	
/******/ 	/* webpack/runtime/hasOwnProperty shorthand */
/******/ 	(() => {
/******/ 		__webpack_require__.o = (obj, prop) => (Object.prototype.hasOwnProperty.call(obj, prop))
/******/ 	})();
/******/ 	
/******/ 	/* webpack/runtime/make namespace object */
/******/ 	(() => {
/******/ 		// define __esModule on exports
/******/ 		__webpack_require__.r = (exports) => {
/******/ 			if(typeof Symbol !== 'undefined' && Symbol.toStringTag) {
/******/ 				Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' });
/******/ 			}
/******/ 			Object.defineProperty(exports, '__esModule', { value: true });
/******/ 		};
/******/ 	})();
/******/ 	
/************************************************************************/
var __webpack_exports__ = {};
__webpack_require__.r(__webpack_exports__);
/* harmony export */ __webpack_require__.d(__webpack_exports__, {
/* harmony export */   add: () => (/* binding */ add)
/* harmony export */ });
function add(a, b) { return a + b; }

/******/ 	return __webpack_exports__;
/******/ })()
;
});`,
  'webpack-chunk': `(self.webpackChunklib = self.webpackChunklib || []).push([[1], {}]);
module.exports = 1;`,
  member: `module.exports = self.name;`,
  'wrong-way-round': `module.exports = typeof globalThis !== 'undefined' ? self : 1;`,
  'other-test': `module.exports = typeof process !== 'undefined' ? 1 : self;`,
  // Not CommonJS here: the parameters are the file's own, and hold nothing.
  'own-exports': `module.exports = (function (exports, module) {
  return typeof exports === 'object' && typeof module !== 'undefined' ? 1 : self;
})();`,
  // A CommonJS file that takes its own `exports` away first.
  'exports-cleared': `var out = module;
exports = undefined;
out.exports = typeof exports === 'object' ? 1 : self;`,
  'exports-looped': `var out = module;
for (exports of [undefined]);
out.exports = typeof exports === 'object' ? 1 : self;`,
  'local-global-this': `module.exports = (function (globalThis) {
  return typeof globalThis !== 'undefined' ? 1 : self;
})();`,
};
