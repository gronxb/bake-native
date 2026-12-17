#ifndef BAKE_URL_BOOTSTRAP_H
#define BAKE_URL_BOOTSTRAP_H

#include <string>

namespace bake {

/// Shared WHATWG-compliant JS `URL` and `URLSearchParams` bootstrap wrapper over the
/// Rust `url_ffi` JSI primitives (`urlParse`, `urlGet`, `urlSet`, `formParse`, `formEncode`).
///
/// Consumed by BOTH `bake_jsi.cpp` (main-thread bare JSI) and `bake_worker.cpp` (Web Workers)
/// so bare main-thread and Worker `URL` / `URLSearchParams` stay 100% identical and match
/// `packages/core/src/web-url.js` (WeakMap brand checks, WebIDL prototype enumerability,
/// USVString surrogate replacement, iterator brand checks, `URL.parse`, `URL.canParse`,
/// 2-arg `delete`/`has`, `size`, and live `searchParams` synchronization).
inline std::string makeUrlBootstrapJs(const char *api_expr, bool delete_api_after_install) {
  std::string js;
  js += "(function(g, api) {\n";
  js += R"JS(
      if (typeof g.URLSearchParams !== 'undefined' || !api || typeof api.formParse !== 'function') {
        return;
      }
      var URL_STATE = new WeakMap();
      var PARAMS_STATE = new WeakMap();
      var PARAMS_ITER_STATE = new WeakMap();
      var noUpdate = function() {};

      var defGlobal = function(name, value) {
        if (typeof g[name] === 'undefined') {
          Object.defineProperty(g, name, {
            value: value,
            writable: true,
            configurable: true,
            enumerable: false
          });
        }
      };

      var makeWebIDLPrototype = function(ctor, tag) {
        var proto = ctor.prototype;
        var names = Object.getOwnPropertyNames(proto);
        for (var i = 0; i < names.length; i++) {
          var key = names[i];
          if (key === 'constructor') continue;
          var desc = Object.getOwnPropertyDescriptor(proto, key);
          if (desc && !desc.enumerable) {
            desc.enumerable = true;
            Object.defineProperty(proto, key, desc);
          }
        }
        Object.defineProperty(proto, Symbol.toStringTag, {
          value: tag,
          writable: false,
          enumerable: false,
          configurable: true
        });
      };

      var getUsp = function(self) {
        var st = self != null && (typeof self === 'object' || typeof self === 'function')
          ? PARAMS_STATE.get(self)
          : undefined;
        if (!st) throw new TypeError('Illegal invocation');
        return st;
      };

      var getUrl = function(self) {
        var st = self != null && (typeof self === 'object' || typeof self === 'function')
          ? URL_STATE.get(self)
          : undefined;
        if (!st) throw new TypeError('Illegal invocation');
        return st;
      };

      var getIter = function(self) {
        var st = self != null && (typeof self === 'object' || typeof self === 'function')
          ? PARAMS_ITER_STATE.get(self)
          : undefined;
        if (!st) throw new TypeError('Illegal invocation');
        return st;
      };

      var usv = function(v) {
        var s = `${v}`;
        var out = '';
        var start = 0;
        for (var i = 0; i < s.length; i++) {
          var c = s.charCodeAt(i);
          if (c >= 0xD800 && c <= 0xDBFF) {
            if (i + 1 < s.length) {
              var next = s.charCodeAt(i + 1);
              if (next >= 0xDC00 && next <= 0xDFFF) {
                i++;
                continue;
              }
            }
            out += s.slice(start, i) + '\uFFFD';
            start = i + 1;
          } else if (c >= 0xDC00 && c <= 0xDFFF) {
            out += s.slice(start, i) + '\uFFFD';
            start = i + 1;
          }
        }
        return start === 0 ? s : out + s.slice(start);
      };

      var IteratorProto = Object.getPrototypeOf(Object.getPrototypeOf([][Symbol.iterator]()));
      var SearchParamsIteratorProto = Object.create(IteratorProto, {
        next: {
          value: function next() {
            var iter = getIter(this);
            var st = iter.target;
            if (st === null || iter.index >= st.list.length) {
              iter.target = null;
              return { value: undefined, done: true };
            }
            var pair = st.list[iter.index++];
            var val = iter.mode === 'keys' ? pair[0] : iter.mode === 'values' ? pair[1] : [pair[0], pair[1]];
            return { value: val, done: false };
          },
          writable: true,
          enumerable: true,
          configurable: true
        }
      });
      Object.defineProperty(SearchParamsIteratorProto, Symbol.toStringTag, {
        value: 'URLSearchParams Iterator',
        writable: false,
        enumerable: false,
        configurable: true
      });

      var createSearchParamsIterator = function(st, mode) {
        var iter = Object.create(SearchParamsIteratorProto);
        PARAMS_ITER_STATE.set(iter, { target: st, mode: mode, index: 0 });
        return iter;
      };
  )JS";
  js += R"JS(
      var initSearchParamsList = function(init) {
        if (init === undefined || init === null || init === '') return [];
        if ((typeof init === 'object' && init !== null) || typeof init === 'function') {
          var iterMethod = init[Symbol.iterator];
          if (iterMethod !== undefined && iterMethod !== null) {
            if (typeof iterMethod !== 'function') {
              throw new TypeError("Failed to construct 'URLSearchParams': The provided value is not iterable.");
            }
            var initState = PARAMS_STATE.get(init);
            if (
              initState &&
              iterMethod === URLSearchParams.prototype[Symbol.iterator] &&
              init.entries === URLSearchParams.prototype.entries
            ) {
              return initState.list.map(function(p) { return [p[0], p[1]]; });
            }
            var list = [];
            var iterable = {};
            iterable[Symbol.iterator] = function() { return iterMethod.call(init); };
            for (var item of iterable) {
              if (item == null || (typeof item !== 'object' && typeof item !== 'function')) {
                throw new TypeError("Failed to construct 'URLSearchParams': The provided value cannot be converted to a sequence.");
              }
              var itemIter = item[Symbol.iterator];
              if (typeof itemIter !== 'function') {
                throw new TypeError("Failed to construct 'URLSearchParams': The provided value cannot be converted to a sequence.");
              }
              var pair = [];
              var pairIterable = {};
              pairIterable[Symbol.iterator] = function() { return itemIter.call(item); };
              for (var el of pairIterable) pair.push(el);
              if (pair.length !== 2) {
                throw new TypeError("Failed to construct 'URLSearchParams': Sequence initializer must only contain pair elements.");
              }
              list.push([usv(pair[0]), usv(pair[1])]);
            }
            return list;
          }
          var recList = [];
          var indexByKey = new Map();
          var keys = Reflect.ownKeys(init);
          for (var i = 0; i < keys.length; i++) {
            var key = keys[i];
            var desc = Object.getOwnPropertyDescriptor(init, key);
            if (!desc || !desc.enumerable) continue;
            var typedKey = usv(key);
            var typedVal = usv(init[key]);
            var existingIdx = indexByKey.get(typedKey);
            if (existingIdx !== undefined) {
              recList[existingIdx][1] = typedVal;
            } else {
              indexByKey.set(typedKey, recList.length);
              recList.push([typedKey, typedVal]);
            }
          }
          return recList;
        }
        var s = usv(init);
        if (s.length > 0 && s.charCodeAt(0) === 0x3F) s = s.slice(1);
        return s.length > 0 ? api.formParse(s) : [];
      };

      class URLSearchParams {
        constructor(init) {
          PARAMS_STATE.set(this, { list: initSearchParamsList(init), update: noUpdate });
        }
        get size() { return getUsp(this).list.length; }
        append(name, value) {
          var st = getUsp(this);
          if (arguments.length < 2) {
            throw new TypeError("Failed to execute 'append' on 'URLSearchParams': 2 arguments required, but only " + arguments.length + " present.");
          }
          st.list.push([usv(name), usv(value)]);
          st.update();
        }
        delete(name, value) {
          var st = getUsp(this);
          if (arguments.length < 1) {
            throw new TypeError("Failed to execute 'delete' on 'URLSearchParams': 1 argument required, but only 0 present.");
          }
          var k = usv(name);
          if (value !== undefined) {
            var v = usv(value);
            st.list = st.list.filter(function(p) { return p[0] !== k || p[1] !== v; });
          } else {
            st.list = st.list.filter(function(p) { return p[0] !== k; });
          }
          st.update();
        }
        get(name) {
          var st = getUsp(this);
          if (arguments.length < 1) {
            throw new TypeError("Failed to execute 'get' on 'URLSearchParams': 1 argument required, but only 0 present.");
          }
          var k = usv(name);
          var list = st.list;
          for (var i = 0; i < list.length; i++) if (list[i][0] === k) return list[i][1];
          return null;
        }
        getAll(name) {
          var st = getUsp(this);
          if (arguments.length < 1) {
            throw new TypeError("Failed to execute 'getAll' on 'URLSearchParams': 1 argument required, but only 0 present.");
          }
          var k = usv(name);
          var out = [];
          var list = st.list;
          for (var i = 0; i < list.length; i++) if (list[i][0] === k) out.push(list[i][1]);
          return out;
        }
        has(name, value) {
          var st = getUsp(this);
          if (arguments.length < 1) {
            throw new TypeError("Failed to execute 'has' on 'URLSearchParams': 1 argument required, but only 0 present.");
          }
          var k = usv(name);
          var list = st.list;
          if (value !== undefined) {
            var v = usv(value);
            for (var i = 0; i < list.length; i++) {
              if (list[i][0] === k && list[i][1] === v) return true;
            }
            return false;
          }
          for (var j = 0; j < list.length; j++) if (list[j][0] === k) return true;
          return false;
        }
        set(name, value) {
          var st = getUsp(this);
          if (arguments.length < 2) {
            throw new TypeError("Failed to execute 'set' on 'URLSearchParams': 2 arguments required, but only " + arguments.length + " present.");
          }
          var k = usv(name);
          var v = usv(value);
          var list = st.list;
          var idx = -1;
          for (var i = 0; i < list.length; i++) if (list[i][0] === k) { idx = i; break; }
          if (idx < 0) list.push([k, v]);
          else {
            list[idx][1] = v;
            var write = idx + 1;
            for (var read = idx + 1; read < list.length; read++) {
              if (list[read][0] !== k) list[write++] = list[read];
            }
            list.length = write;
          }
          st.update();
        }
        sort() {
          var st = getUsp(this);
          st.list = st.list
            .map(function(p, i) { return [p, i]; })
            .sort(function(a, b) { return a[0][0] < b[0][0] ? -1 : a[0][0] > b[0][0] ? 1 : a[1] - b[1]; })
            .map(function(x) { return x[0]; });
          st.update();
        }
        forEach(fn, thisArg) {
          var st = getUsp(this);
          if (arguments.length < 1) {
            throw new TypeError("Failed to execute 'forEach' on 'URLSearchParams': 1 argument required, but only 0 present.");
          }
          if (typeof fn !== 'function') {
            throw new TypeError("Failed to execute 'forEach' on 'URLSearchParams': parameter 1 is not of type 'Function'.");
          }
          for (var i = 0; i < st.list.length; i++) {
            var pair = st.list[i];
            fn.call(thisArg, pair[1], pair[0], this);
          }
        }
        entries() { return createSearchParamsIterator(getUsp(this), 'entries'); }
        keys() { return createSearchParamsIterator(getUsp(this), 'keys'); }
        values() { return createSearchParamsIterator(getUsp(this), 'values'); }
        toString() { return api.formEncode(getUsp(this).list); }
      }
      makeWebIDLPrototype(URLSearchParams, 'URLSearchParams');
      Object.defineProperty(URLSearchParams.prototype, Symbol.iterator, {
        value: URLSearchParams.prototype.entries,
        writable: true,
        enumerable: false,
        configurable: true
      });
      defGlobal('URLSearchParams', URLSearchParams);
  )JS";
  js += R"JS(
      var createBoundParams = function(st) {
        var params = Object.create(URLSearchParams.prototype);
        var q = api.urlGet(st.h, 9);
        var pState = {
          list: q.length > 1 ? api.formParse(q.slice(1)) : [],
          update: function() {
            api.urlSet(st.h, 9, api.formEncode(pState.list));
          }
        };
        PARAMS_STATE.set(params, pState);
        return params;
      };

      var makeUrlFromHandle = function(target, h) {
        URL_STATE.set(target, { h: h, params: null });
        return target;
      };

      class URL {
        constructor(url, base) {
          if (arguments.length < 1) {
            throw new TypeError("Failed to construct 'URL': 1 argument required, but only 0 present.");
          }
          var uStr = usv(url);
          var h = base === undefined
            ? api.urlParse(uStr)
            : api.urlParse(uStr, usv(base));
          if (h === null) {
            throw new TypeError("Failed to construct 'URL': Invalid URL '" + uStr + "'");
          }
          makeUrlFromHandle(this, h);
        }
        static canParse(url, base) {
          if (arguments.length < 1) {
            throw new TypeError("Failed to execute 'canParse' on 'URL': 1 argument required, but only 0 present.");
          }
          var uStr = usv(url);
          var h = base === undefined
            ? api.urlParse(uStr)
            : api.urlParse(uStr, usv(base));
          return h !== null;
        }
        static parse(url, base) {
          if (arguments.length < 1) {
            throw new TypeError("Failed to execute 'parse' on 'URL': 1 argument required, but only 0 present.");
          }
          var uStr = usv(url);
          var h = base === undefined
            ? api.urlParse(uStr)
            : api.urlParse(uStr, usv(base));
          if (h === null) return null;
          return makeUrlFromHandle(Object.create(URL.prototype), h);
        }
        get href() { return api.urlGet(getUrl(this).h, 0); }
        set href(v) {
          var st = getUrl(this);
          var s = usv(v);
          if (!api.urlSet(st.h, 0, s)) {
            throw new TypeError("Failed to set the 'href' property on 'URL': Invalid URL '" + s + "'");
          }
          if (st.params !== null) {
            var q = api.urlGet(st.h, 9);
            PARAMS_STATE.get(st.params).list = q.length > 1 ? api.formParse(q.slice(1)) : [];
          }
        }
        get origin() { return api.urlGet(getUrl(this).h, 1); }
        get protocol() { return api.urlGet(getUrl(this).h, 2); }
        set protocol(v) { var st = getUrl(this); api.urlSet(st.h, 2, usv(v)); }
        get username() { return api.urlGet(getUrl(this).h, 3); }
        set username(v) { var st = getUrl(this); api.urlSet(st.h, 3, usv(v)); }
        get password() { return api.urlGet(getUrl(this).h, 4); }
        set password(v) { var st = getUrl(this); api.urlSet(st.h, 4, usv(v)); }
        get host() { return api.urlGet(getUrl(this).h, 5); }
        set host(v) { var st = getUrl(this); api.urlSet(st.h, 5, usv(v)); }
        get hostname() { return api.urlGet(getUrl(this).h, 6); }
        set hostname(v) { var st = getUrl(this); api.urlSet(st.h, 6, usv(v)); }
        get port() { return api.urlGet(getUrl(this).h, 7); }
        set port(v) { var st = getUrl(this); api.urlSet(st.h, 7, usv(v)); }
        get pathname() { return api.urlGet(getUrl(this).h, 8); }
        set pathname(v) { var st = getUrl(this); api.urlSet(st.h, 8, usv(v)); }
        get search() { return api.urlGet(getUrl(this).h, 9); }
        set search(v) {
          var st = getUrl(this);
          var s = usv(v);
          api.urlSet(st.h, 9, s);
          if (st.params !== null) {
            var q = api.urlGet(st.h, 9);
            PARAMS_STATE.get(st.params).list = q.length > 1 ? api.formParse(q.slice(1)) : [];
          }
        }
        get searchParams() {
          var st = getUrl(this);
          if (st.params === null) st.params = createBoundParams(st);
          return st.params;
        }
        get hash() { return api.urlGet(getUrl(this).h, 10); }
        set hash(v) { var st = getUrl(this); api.urlSet(st.h, 10, usv(v)); }
        toString() { return api.urlGet(getUrl(this).h, 0); }
        toJSON() { return api.urlGet(getUrl(this).h, 0); }
      }
      makeWebIDLPrototype(URL, 'URL');
      defGlobal('URL', URL);
  )JS";
  if (delete_api_after_install) {
    js += "      delete ";
    js += api_expr;
    js += ";\n";
  }
  js += "    })(globalThis, ";
  js += api_expr;
  js += ");\n";
  return js;
}

} // namespace bake

#endif // BAKE_URL_BOOTSTRAP_H
