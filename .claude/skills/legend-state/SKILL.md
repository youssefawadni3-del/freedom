---
name: legend-state
description: >
  Legend-State v3 state management for React Native (jed project). Use when creating
  observables, binding state to components, handling persistence/sync, structuring
  global vs local state, conditional rendering, or network fetching patterns.
  Covers: synced(), ObservablePersistSecureMMKV for tokens, Nitro Fetch for native-side
  networking, batch+delete for logout, Show/Switch for conditional rendering,
  useObservable for component-local state, the $EaseView/reactive.tsx pattern for
  third-party/native components, and the rule that only truly global data (user,
  auth tokens) lives at module level — everything else stays local.
---

# Legend-State v3 – State Handling Rules (React Native / jed)

## Core API

| Action | API |
|--------|-----|
| Create global state | `observable({ ... })` |
| Create local component state | `useObservable(...)` |
| Read raw (no tracking) | `obs$.field.get()` |
| Read without tracking | `obs$.field.peek()` — **not worklet-safe**, JS-thread only |
| Write single field | `obs$.field.set(value)` |
| Write multiple fields on same observable | `obs$.assign({ prop1, prop2 })` |
| Write across multiple observables | `batch(() => { ... })` |
| Delete persisted observable safely | `obs$.delete()` |
| Computed field | inline function inside observable |

---

## ☝️ Render Once — No React State

Components should render once and never re-render due to state changes — only the specific reactive node that changed should update.

- **No `useState`** — use `useObservable` instead
- **No `useReducer`** — model logic inside an observable with actions
- **No `useContext`** for shared state — use a module-level `observable` imported directly
- **No `useEffect` to sync state** — use `synced()` / `syncObservable()` / computed values
- **No prop drilling of state values** — pass `obs$` down, not the extracted value

```tsx
// ❌ causes re-renders, fights Legend-State
const [isOpen, setIsOpen] = useState(false);

// ✅ fine-grained, no re-render of parent
const local$ = useObservable({ isOpen: false });
```

Only acceptable React primitives: `useRef` (native refs) and `useEffect` (side effects tied to lifecycle only, not state sync).

`reactive()` is what makes Render Once possible for components with dynamic props: the subscription moves out of the component function and into the prop, so the wrapped component's own render never re-runs — only the bound prop updates natively. This is why third-party/native components get wrapped once centrally (see `$EaseView` below) rather than read inline via `useValue`.

### React Compiler is enabled — no manual memoization

Never add `useMemo`, `useCallback`, or `React.memo` manually unless there's a measured, specific reason (e.g. a stable worklet function reference the Compiler can't infer).

---

## ⚠️ Global vs Local State — Startup Cost Rule

Only data needed everywhere at app start belongs at module level; module-level observables init on import.

```
✅ Module-level (global):   user$, refreshToken$, isNewUser$
❌ Module-level (avoid):    UI state, screen state, form state, list filters
✅ Component-level:         useObservable() inside the component that owns it
```

---

## Auth & User Store Pattern

```ts
import { batch, observable } from "@legendapp/state";
import { ObservablePersistMMKV } from "@legendapp/state/persist-plugins/mmkv";
import { syncObservable, synced } from "@legendapp/state/sync";
import { ObservablePersistSecureMMKV } from "./mmkvSecure";
import { api } from "./api";
import type { AppUser } from "./types";

export const refreshToken$ = observable<string | null>(null);
syncObservable(refreshToken$, {
  persist: { name: 'refresh-token', plugin: ObservablePersistSecureMMKV },
});

export const isNewUser$ = observable(false);
syncObservable(isNewUser$, {
  persist: { name: 'jed-isNewUser', plugin: ObservablePersistMMKV },
});

export const user$ = observable<AppUser | null>(
  synced({
    get: () => api.me(refreshToken$.peek()!).then(res => {
      if (!res.user) { logout(); }
      return res.user;
    }),
    set: ({ value }) => {
      if (!value) return;
      return api.updateMe(value, refreshToken$.peek()!).then(res => res.user);
    },
    waitFor: refreshToken$,
    persist: {
      name: 'current-user',
      plugin: ObservablePersistSecureMMKV,
      retrySync: true,
    },
  })
);
```

---

## Logout / Delete Account

`batch` across observables + `delete()` (not `set(null)`) for persisted observables — `delete()` clears MMKV safely.

```ts
export const logout = async () => {
  const token = refreshToken$.peek();
  if (token) {
    try { await api.signOut(token); }
    catch (e) { console.error("Failed to sign out on server:", e); }
  }
  batch(() => {
    user$.delete();
    refreshToken$.delete();
  });
};
```

---

## Network: Nitro Fetch

Networking runs through **Nitro Fetch** (native-side), replacing the old worklet-based `bgFetch`. The `api` object stays a typed wrapper — never call fetch directly from component code.

```ts
// api.ts
import { NitroFetch } from "react-native-nitro-fetch"; // confirm exact export

export const api = {
  me: (token: string) => NitroFetch<{ user: AppUser }>(`${API_BASE}/user/me`, { token }),
  updateMe: (patch: Partial<AppUser>, token: string) =>
    NitroFetch<{ user: AppUser }>(`${API_BASE}/user/me`, { token, method: 'PATCH', data: patch }),
  deleteMe: (token: string) => NitroFetch<{ user: AppUser }>(`${API_BASE}/user/me`, { token, method: 'DELETE' }),
  signOut: (token: string) => NitroFetch<{ ok: boolean }>(`${API_BASE}/user/sign-out`, { token, method: 'POST' }),
};
```

`synced()` usage above is unchanged — `get`/`set` call through `api`, only `api.ts`'s internals swapped.

⚠️ Signature above inferred from the old `bgFetch` shape to keep `api.ts` a drop-in — verify against the real Nitro Fetch export/options before relying on it.

---

## Reactivity Philosophy — `$`-components first

`useValue` re-renders the whole component. In `jed`'s 120fps Worklet→Skia pipeline that's a problem, so bind-first, not `useValue`-first:

1. **`$View`, `$Pressable`, `$Text`, `$TextInput`** — built-ins, bind `$prop` directly
2. **`reactive(CustomComponent)`** — custom or third-party components, `$prop` bindings
3. **`Show` / `Switch`** — conditional rendering, parent never re-renders
4. **`observer(Component)`** — only when the whole component's structure is conditional on state
5. **`useValue`** — last resort

```tsx
// ✅ only the $style prop updates, zero component re-render
<$Pressable $style={() => ({ opacity: uiState$.isLoading.get() ? 0.5 : 1 })} />
```

Never use ternaries/`&&` with observables in JSX — use `Show`/`Switch`, which subscribe internally and leave the parent untouched.

```tsx
<Show if={user$} else={<LoginScreen />}>
  <AppNavigator />
</Show>
```

---

## `$EaseView` and other reactive-bound native components

`$EaseView`, `$AnimatedView`, `$Camera` etc. live in `components/ui/reactive.tsx` — the single place third-party/native components get wrapped with `reactive()` and exported with the `$`-prefix convention (matching `$View`, `$Pressable`, `$MyButton`). Import from there, don't wrap inline at the call site.

```tsx
import { $EaseView } from "components/ui/reactive.tsx";
import { $Pressable } from '@legendapp/state/react-native';

<$Pressable onPressIn={() => pressed.set(true)} onPressOut={() => pressed.set(false)}>
  <$EaseView
    $animate={() => ({
      backgroundColor: disabled?.get() ? disabledShadowColor : activeShadowColor,
    })}
    transition={{ easing: "easeOut", type: "timing", duration: 300 }}
    style={styles.shadow}
  />
</$Pressable>
```

`$animate` subscribes at the prop level only — the parent component doesn't re-render, only the native view's animate target updates.

`$EaseView` wraps `EaseView` from `react-native-ease`. For animation values, transitions, and migrating Reanimated code to it, see `.claude/skills/react-native-ease-refactor/SKILL.md`.

---

## Arrays — always `For`

```tsx
import { For } from "@legendapp/state/react";

<For each={store$.todos} item={TodoRow} optimized />

function TodoRow({ item$ }: { item$: Observable<Todo> }) {
  return (
    <$View style={styles.row}>
      <$Pressable onPress={() => item$.completed.set(v => !v)} />
      <$TextInput $value={item$.text} />
    </$View>
  );
}
```

Array objects must have `id`. Use `peek()` for keys in manual maps: `state$.todos.map(item => <Row key={item.peek().id} item={item} />)`

---

## Batching & Assign

```ts
uiState$.assign({ activePanel: 'editor', isLoading: false }); // same observable
batch(() => {                                                  // across observables
  uiState$.assign({ activePanel: 'canvas', isLoading: false });
  mathEngine$.assign({ status: 'idle', result: null });
});
batch(() => { user$.delete(); refreshToken$.delete(); });      // persisted reset
```

---

## Quick Decision Table

| Scenario | Pattern |
|----------|---------|
| Data needed app-wide (user, token) | module-level `observable()` + `syncObservable` |
| Screen/component state | `useObservable()` inside component |
| Sensitive data persistence | `ObservablePersistSecureMMKV` |
| General persistence | `ObservablePersistMMKV` |
| Clear persisted observable | `obs$.delete()` not `obs$.set(null)` |
| Multi-field update same observable | `obs$.assign({ ... })` |
| Multi-observable update | `batch(() => { ... })` |
| Conditional render (show/hide) | `<Show if={obs$}>` |
| Conditional render (multi-branch) | `<Switch value={obs$.status}>` |
| Built-in RN component reactive prop | `<$View $style={...}>` |
| Custom/native/third-party reactive prop | `components/ui/reactive.tsx` → `<$EaseView $animate={...}>` |
| Whole component conditional structure | `observer(Comp)` |
| Reading token in handler/api call | `obs$.peek()` — JS thread only, not worklet-safe |
| List of objects | `<For each={obs$.arr} item={Row} />` |
| API calls | `api` object → Nitro Fetch (native-side) |