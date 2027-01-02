import { cn } from 'cn';
import { ChevronDown, Search, X } from 'lucide-react';
import { forwardRef } from 'react';
import TextareaAutosize from 'react-textarea-autosize';

import { useLocalValue } from '@yuji/client/hooks/useLocalValue';

import type { LucideIcon } from 'lucide-react';
import type { ChangeEvent, ComponentProps, FC } from 'react';
import type { TextareaAutosizeProps } from 'react-textarea-autosize';

interface InputWrapperProps {
  readonly leftIcon?: LucideIcon;
  readonly rightIcon?: LucideIcon;
  readonly onRightIconClick?: () => void;
  readonly containerClassName?: string;
  readonly children: React.ReactNode;
  readonly disabled?: boolean;
}

const InputWrapper: FC<InputWrapperProps> = ({
  leftIcon: LeftIcon,
  rightIcon: RightIcon,
  onRightIconClick,
  containerClassName,
  children,
  disabled,
}) => {
  return (
    <div className={cn('input-wrapper', containerClassName, disabled && 'disabled')}>
      {LeftIcon && <LeftIcon size={14} className="input-icon left" />}
      {children}
      {RightIcon && (
        <RightIcon
          size={14}
          className={cn('input-icon right', onRightIconClick && 'clickable')}
          onClick={onRightIconClick}
          role={onRightIconClick ? 'button' : undefined}
          tabIndex={onRightIconClick ? 0 : undefined}
        />
      )}
    </div>
  );
};

interface TextInputProps extends Omit<ComponentProps<'input'>, 'prefix'> {
  readonly leftIcon?: LucideIcon;
  readonly rightIcon?: LucideIcon;
  readonly onRightIconClick?: () => void;
  readonly containerClassName?: string;
  readonly debounceMs?: number;
}

export const TextInput = forwardRef<HTMLInputElement, TextInputProps>(
  ({ className, containerClassName, leftIcon, rightIcon, onRightIconClick, value, onChange, debounceMs, ...props }, ref) => {
    const [localValue, handleChange] = useLocalValue(value, onChange, debounceMs);

    return (
      <InputWrapper leftIcon={leftIcon} rightIcon={rightIcon} onRightIconClick={onRightIconClick} containerClassName={containerClassName}>
        <input
          ref={ref}
          className={cn('input-base', className, leftIcon && 'pl-9', rightIcon && 'pr-9')}
          value={localValue}
          onChange={handleChange}
          {...props}
        />
      </InputWrapper>
    );
  },
);

export const SearchInput = forwardRef<HTMLInputElement, TextInputProps>(({ value, onChange, ...props }, ref) => {
  const handleClear = () => {
    if (onChange) {
      const event = {
        target: { value: '' },
        currentTarget: { value: '' },
      } as ChangeEvent<HTMLInputElement>;
      onChange(event);
    }
  };

  return (
    <TextInput
      ref={ref}
      leftIcon={Search}
      rightIcon={value ? X : undefined}
      onRightIconClick={handleClear}
      debounceMs={0}
      value={value}
      onChange={onChange}
      {...props}
    />
  );
});

interface SelectInputProps extends ComponentProps<'select'> {
  readonly containerClassName?: string;
}

export const SelectInput = forwardRef<HTMLSelectElement, SelectInputProps>(({ className, containerClassName, children, disabled, ...props }, ref) => {
  return (
    <InputWrapper rightIcon={ChevronDown} containerClassName={containerClassName} disabled={disabled}>
      <select ref={ref} className={cn('select-base', className)} disabled={disabled} {...props}>
        {children}
      </select>
    </InputWrapper>
  );
});

interface TextareaInputProps extends TextareaAutosizeProps {
  readonly debounceMs?: number;
}

export const TextareaInput = forwardRef<HTMLTextAreaElement, TextareaInputProps>(({ className, value, onChange, debounceMs = 0, ...props }, ref) => {
  const [localValue, handleChange] = useLocalValue(value, onChange, debounceMs);

  return <TextareaAutosize ref={ref} className={cn('input-base resize-none', className)} value={localValue} onChange={handleChange} {...props} />;
});

interface TagInputProps {
  readonly tags: ReadonlyArray<string>;
  readonly onChange: (tags: string[]) => void;
  readonly placeholder?: string;
  readonly maxLength?: number;
}

export const TagInput: FC<TagInputProps> = ({ tags, onChange, placeholder, maxLength = 100 }) => {
  const removeTag = (tag: string) => {
    onChange(tags.filter((t) => t !== tag));
  };

  const addTag = (tag: string) => {
    const val = tag.trim().toLowerCase();
    if (val && !tags.includes(val)) {
      onChange([...tags, val]);
    }
  };

  return (
    <div className="input-tag-container">
      {tags.map((tag) => (
        <div key={tag} className="tag-item">
          {tag}
          <button onClick={() => removeTag(tag)} className="tag-remove" type="button">
            <X size={10} />
          </button>
        </div>
      ))}
      <input
        className="input-tag"
        placeholder={tags.length === 0 ? placeholder : ''}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || (e.key === 'Tab' && e.currentTarget.value.trim())) {
            e.preventDefault();
            addTag(e.currentTarget.value);
            e.currentTarget.value = '';
          } else if (e.key === 'Backspace' && !e.currentTarget.value && tags.length > 0) {
            const next = [...tags];
            next.pop();
            onChange(next);
          }
        }}
        maxLength={maxLength}
      />
    </div>
  );
};

const BUTTON_VARIANT = {
  logo: 'btn-logo',
  ghost: 'btn-ghost',
  primary: 'btn-primary',
  secondary: 'btn-secondary',
  info: 'btn-info',
  warning: 'btn-warning',
  danger: 'btn-danger',
  sidebar: 'btn-sidebar',
} as const;

interface ButtonInputProps extends ComponentProps<'button'> {
  readonly variant?: keyof typeof BUTTON_VARIANT;
}

export const ButtonInput = forwardRef<HTMLButtonElement, ButtonInputProps>(({ className, variant = 'ghost', children, ...props }, ref) => {
  return (
    <button ref={ref} className={cn(BUTTON_VARIANT[variant], className)} {...props}>
      {children}
    </button>
  );
});

interface SwitchInputProps {
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
  readonly disabled?: boolean;
  readonly className?: string;
}

export const SwitchInput: FC<SwitchInputProps> = ({ checked, onChange, disabled = false, className }) => {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => !disabled && onChange(!checked)}
      className={cn('input-switch', checked ? 'checked' : 'unchecked', disabled && 'opacity-50 cursor-not-allowed', className)}
    >
      <div className={cn('input-switch-thumb', checked && 'checked')} />
    </button>
  );
};
