import { useCallback, useEffect, useRef, useState } from 'react';

// Submission lifecycle for one form action: reentrancy guard, busy flag,
// clearing prior errors on start, and mapping a failure onto fieldErrors /
// a form-level message. Field values stay with the caller.
//
// `messageForError(error, fieldErrors)` decides the form-level message:
// return a string to show it, `null` to suppress it (field-only errors),
// or `undefined` (the default) to fall back to `error.message`.
// Client-side validation before calling `submit()` uses the exposed
// `setFieldErrors` / `setFormError` escape hatches.
export function useSubmit(action, { onSuccess, messageForError } = {}) {
  const [busy, setBusy] = useState(false);
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState(null);

  const actionRef = useRef(action);
  const optionsRef = useRef({ onSuccess, messageForError });
  const busyRef = useRef(false);
  useEffect(() => { actionRef.current = action; });
  useEffect(() => { optionsRef.current = { onSuccess, messageForError }; });

  const submit = useCallback(async (...args) => {
    if (busyRef.current) return undefined;
    busyRef.current = true;
    setBusy(true);
    setFieldErrors({});
    setFormError(null);
    try {
      const result = await actionRef.current(...args);
      optionsRef.current.onSuccess?.(result);
      return result;
    } catch (error) {
      const fields = error?.fieldErrors ?? {};
      setFieldErrors(fields);
      const custom = optionsRef.current.messageForError?.(error, fields);
      setFormError(custom !== undefined ? custom : (error?.message ?? null));
      return undefined;
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, []);

  const clearFieldError = useCallback((name) => {
    setFieldErrors((prev) => (prev[name] ? { ...prev, [name]: undefined } : prev));
  }, []);

  return { busy, fieldErrors, formError, submit, clearFieldError, setFieldErrors, setFormError };
}

// Focus-on-error companion to useSubmit: when field errors land (client
// validation sets them while idle; server errors land as busy clears),
// move focus to the first errored field that has a ref. `refsMap` maps
// field name -> ref object. Replaces the per-form focus effects that
// ProfilePage/SupportPage used to hand-roll three times.
export function useFocusFirstError(fieldErrors, busy, refsMap) {
  useEffect(() => {
    if (busy || !fieldErrors || !Object.keys(fieldErrors).length) return;
    const first = Object.keys(fieldErrors).find((key) => refsMap?.[key]?.current);
    refsMap?.[first]?.current?.focus();
    // refsMap is a fresh object per render by design; fieldErrors identity
    // + busy are the meaningful triggers.
  }, [fieldErrors, busy]);
}
