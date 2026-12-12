const forbiddenElements = 'script, iframe, object, embed, link, meta, base';
const addressAttributes = ['href', 'xlink:href', 'src', 'action', 'formaction'];

function isScriptAddress(value: string): boolean {
  // Browsers ignore control characters and spaces inside the scheme.
  // eslint-disable-next-line no-control-regex
  return /^(javascript|vbscript|data:text\/html)/i.test(value.replace(/[\x00-\x20]+/g, ''));
}

/**
 * Removes everything from renderer output that could run code: a diagram
 * source may come from a file the user did not write. The page's content
 * security policy blocks inline scripts as well; this keeps the markup clean
 * where the policy does not reach, such as copied or exported output.
 */
export function sanitizeMarkup(markup: string): string {
  const template = document.createElement('template');
  template.innerHTML = markup;
  for (const element of template.content.querySelectorAll(forbiddenElements)) {
    element.remove();
  }
  for (const element of template.content.querySelectorAll('*')) {
    for (const attribute of [...element.attributes]) {
      const name = attribute.name.toLowerCase();
      if (
        name.startsWith('on') ||
        (addressAttributes.includes(name) && isScriptAddress(attribute.value))
      ) {
        element.removeAttribute(attribute.name);
      }
    }
  }
  return template.innerHTML;
}
