import React from 'react';

const parseCommaList = (text: string) => text.split(',').map(value => value.trim()).filter(Boolean);

/**
 * A comma-separated list field (platforms, service types). It keeps the text
 * as typed, so a comma or space can be typed before the next value, and
 * reports the list.
 */
const CommaListInput: React.FC<Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> & {
  values: string[];
  onValuesChange: (values: string[]) => void;
}> = ({ values, onValuesChange, onBlur, ...props }) => {
  const [text, setText] = React.useState(() => values.join(', '));
  const joined = values.join(', ');
  // A list changed elsewhere (a reset or a template) replaces the text.
  React.useEffect(() => {
    setText(current => parseCommaList(current).join(', ') === joined ? current : joined);
  }, [joined]);
  return (
    <input
      {...props}
      value={text}
      onChange={event => { setText(event.target.value); onValuesChange(parseCommaList(event.target.value)); }}
      onBlur={event => { setText(joined); onBlur?.(event); }}
    />
  );
};

export default CommaListInput;
