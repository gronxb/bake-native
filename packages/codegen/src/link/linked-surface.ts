import type { AppModuleUnit } from './types.ts';

// A file header opts a module into the same four C exports as a prebuilt desktop plugin.
// Direct references keep the implementation linked even when the linker strips unused symbols.
export function linkedSurface(unit: AppModuleUnit, definition: string): string {
  if (!unit.files.some((f) => f.text.split(/\r?\n/, 1)[0]?.trim() === '// bake:desktop-surface-v1')) return definition;
  const prefix = 'bake_surface_' + unit.module + '_v1_';
  return `{
        use std::ffi::{c_char, c_void};
        type Emit = unsafe extern "C" fn(*mut c_void, u64, u32, u32, *const u8, usize);
        unsafe extern "C" {
            fn ${prefix}name() -> *const c_char;
            fn ${prefix}open(payload: *const u8, len: usize) -> *mut c_void;
            fn ${prefix}read(handle: *mut c_void, seq: u64, ctx: *mut c_void, emit: Emit) -> u32;
            fn ${prefix}close(handle: *mut c_void);
        }
        let module = ${definition};
        unsafe { bake_host_gpui::plugin::linked_surface(module, ${prefix}name, ${prefix}open, ${prefix}read, ${prefix}close) }
    }`;
}
