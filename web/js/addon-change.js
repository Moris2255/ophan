const WHERE = { start: 'prepend', end: 'append', before: 'before', after: 'after' };

const hidden = new Map();
export function changeTools(undo) {
  const find = (target) => {
    const el = typeof target === 'string' ? document.querySelector(target) : target;
    if (!el) throw new Error(`not found on the page: ${target}`);
    return el;
  };
  const later = (fn) => {
    let done = false;
    const off = () => { if (!done) { done = true; fn(); } };
    undo.push(off);
    return off;
  };
  return {
    style(css) {
      const el = document.createElement('style');
      el.textContent = css;
      document.head.append(el);
      return later(() => el.remove());
    },
    place(target, el, where = 'end') {
      const to = find(target);
      if (where === 'instead') {
        const was = hidden.get(to) ?? { n: 0, display: to.style.display };
        was.n++;
        hidden.set(to, was);
        to.before(el);
        to.style.display = 'none';
        return later(() => {
          el.remove();
          if (--was.n) return;
          hidden.delete(to);
          to.style.display = was.display;
        });
      }
      if (!WHERE[where]) throw new Error(`where must be ${Object.keys(WHERE).join(', ')} or instead`);
      to[WHERE[where]](el);
      return later(() => el.remove());
    },
    on(target, event, fn, options) {
      const el = find(target);
      el.addEventListener(event, fn, options);
      return later(() => el.removeEventListener(event, fn, options));
    },
    replace(object, name, make) {
      const own = Object.hasOwn(object, name), before = object[name];
      const isCall = typeof before === 'function';
      const made = isCall ? make(before.bind(object)) : make;
      let live = true;
      const now = isCall ? function (...args) { return (live ? made : before).apply(this, args); } : made;
      object[name] = now;
      return later(() => {
        live = false;
        if (object[name] !== now) return;
        if (own) object[name] = before; else delete object[name];
      });
    },
  };
}
