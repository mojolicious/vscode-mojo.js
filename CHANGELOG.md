## 5.0.0
- Rewrote the template grammar to follow the `@mojojs/template` parser
  - JavaScript code can no longer leak out of tags and break the highlighting of the rest of the template
  - Added support for template blocks and their parameters, as well as `<{{block}}>` replacements
- Fixed `tmpl` template literals, which only highlighted HTML and ignored all template syntax, as well as `${...}` in HTML
  attributes
- The snippets are now available in `.tmpl` files, instead of HTML files
- VS Code 1.75 or newer is now required

## 1.0.0
- Initial release
