import type { JSX } from "@solidjs/web";
import type { Store } from "solid-js";

import { createContext, createStore, useContext } from "solid-js";

/**
 * The key for each app action
 *
 * A key is a `KeyboardEvent.key` value pressed with Ctrl (or Cmd on macOS).
 * `false` gives the action no shortcut.
 */
interface Keybindings {
  readonly toggleSidebar: string | false;
}

/** The state that the whole app shares. */
interface AppState {
  readonly keybindings: Keybindings;
}

/** The only ways to change the app state. */
interface AppStateActions {
  readonly setKeybinding: <Action extends keyof Keybindings>(
    action: Action,
    key: Keybindings[Action],
  ) => void;
}

/** A read-only store and its actions, in the shape `createStore` returns. */
type AppStateContextValue = readonly [
  state: Store<AppState>,
  actions: AppStateActions,
];

const defaultKeybindings: Keybindings = { toggleSidebar: "b" };

const AppStateContext = createContext<AppStateContextValue>();

/**
 * Reads the app state and its actions
 *
 * Throws `ContextNotFoundError` outside an `AppStateProvider`.
 */
const useAppState = (): AppStateContextValue => useContext(AppStateContext);

/**
 * Owns the app state
 *
 * Components read the store and change it only through the actions, so every
 * write is in this file.
 */
function AppStateProvider(props: {
  readonly children: JSX.Element;
  /** Bindings that replace the defaults, for tests and saved settings. */
  readonly initialKeybindings?: Partial<Keybindings>;
}): JSX.Element {
  const [state, setState] = createStore<AppState>({
    keybindings: { ...defaultKeybindings, ...props.initialKeybindings },
  });

  const actions: AppStateActions = {
    setKeybinding: (action, key) => {
      setState((draft) => {
        draft.keybindings[action] = key;
      });
    },
  };

  return (
    <AppStateContext value={[state, actions]}>{props.children}</AppStateContext>
  );
}

export { AppStateProvider, defaultKeybindings, useAppState };
export type { AppState, AppStateActions, AppStateContextValue, Keybindings };
