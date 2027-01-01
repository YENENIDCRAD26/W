import React, { useCallback, useEffect, useRef } from 'react';

export interface ImeSafeInputProps
  extends Omit<
    React.InputHTMLAttributes<HTMLInputElement>,
    'value' | 'defaultValue' | 'onChange'
  > {
  value: string;
  onValueChange: (nextValue: string) => void;
  onPresenceChange?: (hasText: boolean) => void;
  inputRef?: React.RefObject<HTMLInputElement | null>;
}

/**
 * Uncontrolled + IME-Composition-Safe <input> built specifically for Android WebView (Arabic/CJK IME).
 * Prevents React from rewriting `input.value` during compositionstart..compositionend so Arabic
 * characters are never dropped or stripped while shaping/linking in Gboard or Samsung Keyboard.
 */
export const ImeSafeInput: React.FC<ImeSafeInputProps> = ({
  value,
  onValueChange,
  onPresenceChange,
  inputRef,
  dir = 'auto',
  lang = 'ar',
  autoComplete = 'off',
  autoCorrect = 'off',
  autoCapitalize = 'none',
  spellCheck = false,
  onCompositionStart,
  onCompositionUpdate,
  onCompositionEnd,
  onBlur,
  onFocus,
  onKeyDown,
  ...rest
}) => {
  const innerRef = useRef<HTMLInputElement | null>(null);
  const initialDefaultRef = useRef<string>(value);
  const isComposingRef = useRef<boolean>(false);
  const lastCommittedRef = useRef<string>(value);
  const lastPresenceRef = useRef<boolean>(value.length > 0);
  const onValueChangeRef = useRef(onValueChange);
  const onPresenceChangeRef = useRef(onPresenceChange);

  onValueChangeRef.current = onValueChange;
  onPresenceChangeRef.current = onPresenceChange;

  const setMergedRef = useCallback(
    (node: HTMLInputElement | null) => {
      innerRef.current = node;
      if (inputRef) {
        (inputRef as React.MutableRefObject<HTMLInputElement | null>).current = node;
      }
    },
    [inputRef]
  );

  const notifyPresence = useCallback((raw: string) => {
    const hasText = raw.length > 0;
    if (hasText !== lastPresenceRef.current) {
      lastPresenceRef.current = hasText;
      onPresenceChangeRef.current?.(hasText);
    }
  }, []);

  // Sync external programmatic updates (clear, tab switch, voice, suggestion pick) safely
  useEffect(() => {
    if (isComposingRef.current) return;
    const el = innerRef.current;
    if (!el) return;
    if (value !== lastCommittedRef.current && el.value !== value) {
      el.value = value;
      lastCommittedRef.current = value;
      notifyPresence(value);
    } else if (el.value === value) {
      lastCommittedRef.current = value;
      notifyPresence(value);
    }
  }, [value, notifyPresence]);

  const handleCompositionStart = (e: React.CompositionEvent<HTMLInputElement>) => {
    isComposingRef.current = true;
    onCompositionStart?.(e);
  };

  const handleCompositionUpdate = (e: React.CompositionEvent<HTMLInputElement>) => {
    isComposingRef.current = true;
    notifyPresence(e.currentTarget.value);
    onCompositionUpdate?.(e);
  };

  const handleCompositionEnd = (e: React.CompositionEvent<HTMLInputElement>) => {
    isComposingRef.current = false;
    const finalVal = e.currentTarget.value;
    lastCommittedRef.current = finalVal;
    notifyPresence(finalVal);
    onValueChangeRef.current(finalVal);
    onCompositionEnd?.(e);
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const nativeComposing = Boolean((e.nativeEvent as InputEvent | undefined)?.isComposing);
    const nextVal = e.currentTarget.value;
    notifyPresence(nextVal);

    if (isComposingRef.current || nativeComposing) {
      return;
    }

    if (nextVal !== lastCommittedRef.current) {
      lastCommittedRef.current = nextVal;
      onValueChangeRef.current(nextVal);
    }
  };

  const handleBlur = (e: React.FocusEvent<HTMLInputElement>) => {
    if (isComposingRef.current) {
      isComposingRef.current = false;
    }
    const curVal = e.currentTarget.value;
    notifyPresence(curVal);
    if (curVal !== lastCommittedRef.current) {
      lastCommittedRef.current = curVal;
      onValueChangeRef.current(curVal);
    }
    onBlur?.(e);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      const curVal = e.currentTarget.value;
      if (curVal !== lastCommittedRef.current) {
        lastCommittedRef.current = curVal;
        notifyPresence(curVal);
        onValueChangeRef.current(curVal);
      }
    }
    onKeyDown?.(e);
  };

  return (
    <input
      {...rest}
      ref={setMergedRef}
      defaultValue={initialDefaultRef.current}
      dir={dir}
      lang={lang}
      autoComplete={autoComplete}
      autoCorrect={autoCorrect}
      autoCapitalize={autoCapitalize}
      spellCheck={spellCheck}
      onCompositionStart={handleCompositionStart}
      onCompositionUpdate={handleCompositionUpdate}
      onCompositionEnd={handleCompositionEnd}
      onChange={handleChange}
      onFocus={onFocus}
      onBlur={handleBlur}
      onKeyDown={handleKeyDown}
    />
  );
};

export interface ImeSafeTextareaProps
  extends Omit<
    React.TextareaHTMLAttributes<HTMLTextAreaElement>,
    'value' | 'defaultValue' | 'onChange'
  > {
  value: string;
  onValueChange: (nextValue: string) => void;
  onPresenceChange?: (hasText: boolean) => void;
  textareaRef?: React.RefObject<HTMLTextAreaElement | null>;
}

export const ImeSafeTextarea: React.FC<ImeSafeTextareaProps> = ({
  value,
  onValueChange,
  onPresenceChange,
  textareaRef,
  dir = 'auto',
  lang = 'ar',
  autoComplete = 'off',
  autoCorrect = 'off',
  autoCapitalize = 'none',
  spellCheck = false,
  onCompositionStart,
  onCompositionUpdate,
  onCompositionEnd,
  onBlur,
  onFocus,
  onKeyDown,
  ...rest
}) => {
  const innerRef = useRef<HTMLTextAreaElement | null>(null);
  const initialDefaultRef = useRef<string>(value);
  const isComposingRef = useRef<boolean>(false);
  const lastCommittedRef = useRef<string>(value);
  const lastPresenceRef = useRef<boolean>(value.length > 0);
  const onValueChangeRef = useRef(onValueChange);
  const onPresenceChangeRef = useRef(onPresenceChange);

  onValueChangeRef.current = onValueChange;
  onPresenceChangeRef.current = onPresenceChange;

  const setMergedRef = useCallback(
    (node: HTMLTextAreaElement | null) => {
      innerRef.current = node;
      if (textareaRef) {
        (textareaRef as React.MutableRefObject<HTMLTextAreaElement | null>).current = node;
      }
    },
    [textareaRef]
  );

  const notifyPresence = useCallback((raw: string) => {
    const hasText = raw.length > 0;
    if (hasText !== lastPresenceRef.current) {
      lastPresenceRef.current = hasText;
      onPresenceChangeRef.current?.(hasText);
    }
  }, []);

  useEffect(() => {
    if (isComposingRef.current) return;
    const el = innerRef.current;
    if (!el) return;
    if (value !== lastCommittedRef.current && el.value !== value) {
      el.value = value;
      lastCommittedRef.current = value;
      notifyPresence(value);
    } else if (el.value === value) {
      lastCommittedRef.current = value;
      notifyPresence(value);
    }
  }, [value, notifyPresence]);

  const handleCompositionStart = (e: React.CompositionEvent<HTMLTextAreaElement>) => {
    isComposingRef.current = true;
    onCompositionStart?.(e);
  };

  const handleCompositionUpdate = (e: React.CompositionEvent<HTMLTextAreaElement>) => {
    isComposingRef.current = true;
    notifyPresence(e.currentTarget.value);
    onCompositionUpdate?.(e);
  };

  const handleCompositionEnd = (e: React.CompositionEvent<HTMLTextAreaElement>) => {
    isComposingRef.current = false;
    const finalVal = e.currentTarget.value;
    lastCommittedRef.current = finalVal;
    notifyPresence(finalVal);
    onValueChangeRef.current(finalVal);
    onCompositionEnd?.(e);
  };

  const handleChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const nativeComposing = Boolean((e.nativeEvent as InputEvent | undefined)?.isComposing);
    const nextVal = e.currentTarget.value;
    notifyPresence(nextVal);

    if (isComposingRef.current || nativeComposing) {
      return;
    }

    if (nextVal !== lastCommittedRef.current) {
      lastCommittedRef.current = nextVal;
      onValueChangeRef.current(nextVal);
    }
  };

  const handleBlur = (e: React.FocusEvent<HTMLTextAreaElement>) => {
    if (isComposingRef.current) {
      isComposingRef.current = false;
    }
    const curVal = e.currentTarget.value;
    notifyPresence(curVal);
    if (curVal !== lastCommittedRef.current) {
      lastCommittedRef.current = curVal;
      onValueChangeRef.current(curVal);
    }
    onBlur?.(e);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      const curVal = e.currentTarget.value;
      if (curVal !== lastCommittedRef.current) {
        lastCommittedRef.current = curVal;
        notifyPresence(curVal);
        onValueChangeRef.current(curVal);
      }
    }
    onKeyDown?.(e);
  };

  return (
    <textarea
      {...rest}
      ref={setMergedRef}
      defaultValue={initialDefaultRef.current}
      dir={dir}
      lang={lang}
      autoComplete={autoComplete}
      autoCorrect={autoCorrect}
      autoCapitalize={autoCapitalize}
      spellCheck={spellCheck}
      onCompositionStart={handleCompositionStart}
      onCompositionUpdate={handleCompositionUpdate}
      onCompositionEnd={handleCompositionEnd}
      onChange={handleChange}
      onFocus={onFocus}
      onBlur={handleBlur}
      onKeyDown={handleKeyDown}
    />
  );
};
