// ALL user-identity state lives on ONE observable (Youssef: be
// minimalistic about creating proxies — the legend-state skill's own
// example splits this into separate user$/isNewUser$/refreshToken$
// top-level observables, but those are all really the same concern,
// "who is this device/session", so they're fields on one object here
// instead of three separate observables).
//
// `user` is deliberately loose (`AppUser | null`, itself minimal) — the
// real backend/auth schema is still TBD (see the root CLAUDE.md); this
// is a placeholder shape, not a real decision about what a user record
// contains. Expand it once that schema exists rather than guessing now.
// Any future auth field (refreshToken, etc.) joins THIS SAME observable
// too, for the same reason isNewUser/user live together.
import { observable } from '@legendapp/state';
import { syncObservable } from '@legendapp/state/sync';
import { ObservablePersistMMKV } from '@legendapp/state/persist-plugins/mmkv';

export type AppUser = {
  id: string;
  isOnboarded: boolean;
} | null;

export const userState$ = observable({
  // No persisted record yet -> this device has never completed
  // onboarding -> true is the correct default for a fresh install.
  isNewUser: true,
  user: null as AppUser,
});

syncObservable(userState$, {
  persist: { name: 'jed-userState', plugin: ObservablePersistMMKV },
});

// Plain (non-observable) snapshot of "has this device been through Entry
// before", read ONCE at import time — WelcomeScreen uses it in a bare
// ternary (not `.get()`), so its greeting line is decided by whatever was
// true at app start, not by anything `isNewUser` does DURING the current
// onboarding flow. `peek()` is safe here: MMKV persistence hydrates
// synchronously before this module's top-level code runs, so this
// reflects the real persisted value from a previous session.
export const hasVisitedEntry = !userState$.isNewUser.peek();
