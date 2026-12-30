'use client';

import React from 'react';

export interface FormFieldControlProps {
  id: string;
  'aria-invalid'?: true;
  'aria-describedby'?: string;
}

export function buildDescribedBy(
  id: string,
  options: {
    error?: string | null;
    hint?: string | null;
    describedBy?: string;
  }
): string | undefined {
  const ids: string[] = [];
  if (options.error?.trim()) {
    ids.push(`${id}-error`);
  }
  if (options.hint?.trim()) {
    ids.push(`${id}-hint`);
  }
  if (options.describedBy) {
    for (const token of options.describedBy.trim().split(/\s+/)) {
      if (token && !ids.includes(token)) {
        ids.push(token);
      }
    }
  }
  return ids.length > 0 ? ids.join(' ') : undefined;
}

interface FormFieldBaseProps {
  id: string;
  label: string;
  hint?: string;
  hintPlacement?: 'label' | 'below';
  error?: string | null;
  describedBy?: string;
  labelClassName?: string;
  className?: string;
}

export type FormFieldRenderProps = FormFieldBaseProps & {
  children: (controlProps: FormFieldControlProps) => React.ReactNode;
};

export type FormFieldInputProps = FormFieldBaseProps &
  Omit<
    React.InputHTMLAttributes<HTMLInputElement>,
    'id' | 'children' | 'className' | 'aria-invalid'
  > & {
    children?: undefined;
    inputClassName?: string;
    inputRef?: React.Ref<HTMLInputElement>;
  };

export type FormFieldProps = FormFieldRenderProps | FormFieldInputProps;

export function FormField(props: FormFieldProps) {
  const {
    id,
    label,
    hint,
    hintPlacement = 'label',
    error,
    describedBy,
    labelClassName = 'block text-sm font-medium text-main',
    className = 'space-y-1.5',
  } = props;

  const normalizedError = error?.trim() || null;
  const normalizedHint = hint?.trim() || null;
  const callerDescribedBy =
    props.children === undefined
      ? [describedBy, props['aria-describedby']].filter(Boolean).join(' ') || undefined
      : describedBy;

  const ariaDescribedBy = buildDescribedBy(id, {
    error: normalizedError,
    hint: normalizedHint,
    describedBy: callerDescribedBy,
  });

  const controlProps: FormFieldControlProps = {
    id,
    ...(normalizedError ? { 'aria-invalid': true as const } : {}),
    ...(ariaDescribedBy ? { 'aria-describedby': ariaDescribedBy } : {}),
  };

  let control: React.ReactNode;
  if (typeof props.children === 'function') {
    control = props.children(controlProps);
  } else {
    const inputProps = { ...props };
    delete inputProps.hint;
    delete inputProps.hintPlacement;
    delete inputProps.error;
    delete inputProps.describedBy;
    delete inputProps.labelClassName;
    delete inputProps.className;
    delete inputProps.children;
    delete inputProps['aria-describedby'];

    const { inputClassName, inputRef, ...inputAttrs } = inputProps;
    const htmlInputAttrs: React.InputHTMLAttributes<HTMLInputElement> = { ...inputAttrs };
    delete (htmlInputAttrs as { id?: string }).id;
    delete (htmlInputAttrs as { label?: string }).label;

    control = (
      <input
        ref={inputRef}
        {...htmlInputAttrs}
        {...controlProps}
        className={inputClassName ? `input-editorial ${inputClassName}` : 'input-editorial'}
      />
    );
  }

  return (
    <div className={className}>
      {normalizedHint && hintPlacement === 'label' ? (
        <div className="flex items-baseline justify-between gap-2">
          <label htmlFor={id} className={labelClassName}>
            {label}
          </label>
          <span id={`${id}-hint`} className="text-xs text-muted">
            {normalizedHint}
          </span>
        </div>
      ) : (
        <label htmlFor={id} className={labelClassName}>
          {label}
        </label>
      )}

      {control}

      {normalizedError ? (
        <p id={`${id}-error`} className="text-xs font-medium text-destructive">
          {normalizedError}
        </p>
      ) : null}

      {normalizedHint && hintPlacement === 'below' ? (
        <p id={`${id}-hint`} className="text-xs text-muted">
          {normalizedHint}
        </p>
      ) : null}
    </div>
  );
}
