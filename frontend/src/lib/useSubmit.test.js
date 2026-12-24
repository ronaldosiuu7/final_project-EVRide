// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useFocusFirstError, useSubmit } from './useSubmit.js';

function fieldError(message = 'Lỗi trường.') {
  const error = new Error(message);
  error.fieldErrors = { amount: 'Số tiền không hợp lệ.' };
  return error;
}

describe('useSubmit', () => {
  it('runs the action, toggles busy, and reports the result to onSuccess', async () => {
    const onSuccess = vi.fn();
    const { result } = renderHook(() => useSubmit(async () => 'done', { onSuccess }));

    let returned;
    await act(async () => { returned = await result.current.submit(); });

    expect(returned).toBe('done');
    expect(onSuccess).toHaveBeenCalledWith('done');
    expect(result.current.busy).toBe(false);
    expect(result.current.fieldErrors).toEqual({});
    expect(result.current.formError).toBeNull();
  });

  it('ignores a second submit while one is in flight', async () => {
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const action = vi.fn(() => gate);
    const { result } = renderHook(() => useSubmit(action));

    let first;
    let second;
    await act(async () => {
      first = result.current.submit();
      second = result.current.submit();
    });
    expect(action).toHaveBeenCalledTimes(1);
    expect(result.current.busy).toBe(true);

    await act(async () => { release('ok'); await first; });
    expect(await second).toBeUndefined();
    expect(result.current.busy).toBe(false);
  });

  it('maps ApiError fieldErrors and falls back to the error message', async () => {
    const { result } = renderHook(() => useSubmit(async () => { throw fieldError(); }));

    await act(async () => { await result.current.submit(); });

    expect(result.current.fieldErrors).toEqual({ amount: 'Số tiền không hợp lệ.' });
    expect(result.current.formError).toBe('Lỗi trường.');
    expect(result.current.busy).toBe(false);
  });

  it('lets messageForError override or suppress the form-level message', async () => {
    const suppress = renderHook(() => useSubmit(
      async () => { throw fieldError(); },
      { messageForError: (_error, fields) => (Object.keys(fields).length ? null : 'fallback') },
    ));
    await act(async () => { await suppress.result.current.submit(); });
    expect(suppress.result.current.formError).toBeNull();

    const override = renderHook(() => useSubmit(
      async () => { throw fieldError(); },
      { messageForError: () => 'Thông báo riêng.' },
    ));
    await act(async () => { await override.result.current.submit(); });
    expect(override.result.current.formError).toBe('Thông báo riêng.');
  });

  it('clears prior errors when a new submit starts', async () => {
    let fail = true;
    const { result } = renderHook(() => useSubmit(async () => {
      if (fail) throw fieldError();
      return 'ok';
    }));

    await act(async () => { await result.current.submit(); });
    expect(result.current.formError).not.toBeNull();

    fail = false;
    await act(async () => { await result.current.submit(); });
    expect(result.current.fieldErrors).toEqual({});
    expect(result.current.formError).toBeNull();
  });

  it('supports client-side validation via the exposed setters', async () => {
    const { result } = renderHook(() => useSubmit(async () => 'ok'));

    act(() => { result.current.setFieldErrors({ rating: 'Chọn số sao từ 1 đến 5.' }); });
    expect(result.current.fieldErrors.rating).toBe('Chọn số sao từ 1 đến 5.');

    act(() => { result.current.clearFieldError('rating'); });
    expect(result.current.fieldErrors.rating).toBeUndefined();

    act(() => { result.current.setFormError('Nhập số tiền hợp lệ.'); });
    expect(result.current.formError).toBe('Nhập số tiền hợp lệ.');
  });
});

describe('useFocusFirstError', () => {
  function fakeRef() {
    return { current: { focus: vi.fn() } };
  }

  it('focuses the first errored field with a ref once idle', () => {
    const emailRef = fakeRef();
    const passwordRef = fakeRef();
    const refs = { email: emailRef, password: passwordRef };
    const { rerender } = renderHook(
      ({ errors, busy }) => useFocusFirstError(errors, busy, refs),
      { initialProps: { errors: {}, busy: false } },
    );
    rerender({ errors: { password: 'Sai mật khẩu.', email: 'Sai email.' }, busy: false });
    expect(passwordRef.current.focus).toHaveBeenCalledTimes(1);
    expect(emailRef.current.focus).not.toHaveBeenCalled();
  });

  it('waits while busy, then focuses when the submit settles', () => {
    const nameRef = fakeRef();
    const { rerender } = renderHook(
      ({ errors, busy }) => useFocusFirstError(errors, busy, { name: nameRef }),
      { initialProps: { errors: { name: 'Thiếu tên.' }, busy: true } },
    );
    expect(nameRef.current.focus).not.toHaveBeenCalled();
    rerender({ errors: { name: 'Thiếu tên.' }, busy: false });
    expect(nameRef.current.focus).toHaveBeenCalledTimes(1);
  });

  it('skips errored fields without refs', () => {
    const onlyRef = fakeRef();
    const { rerender } = renderHook(
      ({ errors }) => useFocusFirstError(errors, false, { present: onlyRef }),
      { initialProps: { errors: {} } },
    );
    rerender({ errors: { missing: 'Lỗi.', present: 'Lỗi.' } });
    expect(onlyRef.current.focus).toHaveBeenCalledTimes(1);
  });

  it('does not refocus on unrelated renders with the same errors', () => {
    const name = fakeRef();
    const errors = { name: 'Required' };
    const { rerender } = renderHook(() => useFocusFirstError(errors, false, { name }));
    rerender();
    expect(name.current.focus).toHaveBeenCalledTimes(1);
  });
});
