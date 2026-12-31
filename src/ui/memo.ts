import { Component, h, type ComponentType, type VNode } from "preact";

/** Same properties, one by one (the very same objects: what an action changed is a new object, see domain/data.ts). */
export function sameProps(a: object, b: object): boolean {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => Object.is(a[k as never], b[k as never]));
}

/**
 * A component drawn again only when one of its properties changes. The texts are read while drawing, so what it receives must
 * change with the language too (a `lang` property, or `actions`, which are made again for each language).
 * (preact/compat has the same thing, but would add a whole layer to the app.)
 */
export function memo<P extends object>(Inner: (props: P) => VNode | null): ComponentType<P> {
  return class Memo extends Component<P> {
    override shouldComponentUpdate(next: Readonly<P>) {
      return !sameProps(this.props, next);
    }
    render() {
      return h(Inner as ComponentType<P>, this.props as P);
    }
  };
}
