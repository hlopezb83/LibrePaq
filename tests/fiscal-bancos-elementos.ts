import { Children, isValidElement, type ReactNode } from 'react';

export function controls<T>(tree: ReactNode, type: (props: T) => ReactNode): T[] {
  const matches:T[] = [];
  Children.forEach(tree, node => {
    if (isValidElement<T>(node) && node.type === type) matches.push(node.props);
    else if (isValidElement<{children?:ReactNode}>(node)) matches.push(...controls(node.props.children, type));
  });
  return matches;
}
