// Import this before `@openuidev/react-lang`. In development builds react-lang mounts the
// OpenUI devtools unless this flag is already set, and that would load extra code that the
// offline claim cannot allow. Production builds drop the devtools block entirely.
// Same approach as wildsentia's privateRenderer.ts.
export const DEVTOOLS_AUTO_MOUNT_FLAG = Symbol.for('openui.devtools.autoMount');

Reflect.set(globalThis, DEVTOOLS_AUTO_MOUNT_FLAG, true);
