import { useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { SearchInput } from '../../components/ui';

export interface AdminSearchInputProps {
  id: string;
  label: string;
  value: string;
  onDebouncedChange: (value: string) => void;
  placeholder: string;
  clearAriaLabel: string;
  isFetching?: boolean;
  className?: string;
}

export function AdminSearchInput({
  id,
  label,
  value,
  onDebouncedChange,
  placeholder,
  clearAriaLabel,
  isFetching = false,
  className = 'w-full sm:w-64'
}: AdminSearchInputProps) {
  const [inputValue, setInputValue] = useState(value);
  const onDebouncedChangeRef = useRef(onDebouncedChange);

  useEffect(() => {
    onDebouncedChangeRef.current = onDebouncedChange;
  }, [onDebouncedChange]);

  useEffect(() => {
    setInputValue(value);
  }, [value]);

  useEffect(() => {
    const timer = setTimeout(() => {
      if (inputValue !== value) {
        onDebouncedChangeRef.current(inputValue);
      }
    }, 220);
    return () => clearTimeout(timer);
  }, [inputValue, value]);

  const handleChange = (next: string) => {
    setInputValue(next);
    if (next === '' && value !== '') {
      onDebouncedChangeRef.current('');
    }
  };

  return (
    <div className={`relative ${className}`}>
      <label htmlFor={id} className="visually-hidden">
        {label}
      </label>
      <SearchInput
        id={id}
        size="sm"
        value={inputValue}
        onChange={handleChange}
        placeholder={placeholder}
        clearLabel={clearAriaLabel}
        autoCorrect="off"
        autoCapitalize="none"
        spellCheck={false}
        enterKeyHint="search"
        className={`rounded-xl ${isFetching ? 'pr-14' : ''}`}
      />
      {isFetching && (
        <Loader2
          className={`w-3.5 h-3.5 text-slate-600 pointer-events-none animate-spin absolute top-1/2 -translate-y-1/2 ${
            inputValue ? 'right-8' : 'right-2.5'
          }`}
          aria-hidden="true"
        />
      )}
    </div>
  );
}
