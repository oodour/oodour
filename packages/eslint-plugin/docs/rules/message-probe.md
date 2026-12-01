# @oodour/message-probe

📝 Report a message sent only after asking whether the collaborator has it.

💼 This rule is enabled in the following [configs](https://github.com/oodour/oodour/blob/main/packages/eslint-plugin/README.md#use-a-preset): 🔒 `strict`, 🔐 `strict-type-checked`.

<!-- end auto-generated rule header -->

## Rule details

The rule reports a call the code makes only after asking whether the callee is there:

- an optional call, `shape.render?.()` or `enter?.(node)`;
- a call in the branch a guard opens when it finds the same callee present: `typeof shape.render === 'function'`,
  `'render' in shape`, `shape.render`, `shape.render !== undefined` or `shape.render != null`, as the test of an `if`
  or a ternary, or on the left of `&&`.

It leaves alone a probe followed by reading the member as data (`'parseError' in result` and then
`result.parseError`), a check on whether the receiver itself is there (`shape?.render()`), a call in a function that
returns a type predicate, which parses a value of unknown shape, and a guard that returns early instead of opening a
branch.

Asking a collaborator whether it has a message before sending it is Manual Dispatch with the class name taken out. The
sender still decides what to do by inspecting what it was given, so it knows more than it needs to, and every kind of
collaborator that lacks the message adds to what it must know. Doing nothing is a behaviour too. Cure: give every
collaborator the message, and where one has nothing to do, give it a method that does nothing: a Null Object, or an
empty hook method in the parent class or the role's shared module, which the sender then always calls. A check that
must stay, on data from outside the program, belongs in one wrapper at the edge that turns it into objects the rest of
the code can send messages to, or in the factory that picks the object.

### Examples

#### Incorrect

```ts
function publish(article: Article, notifier: Notifier) {
  article.publish();
  notifier.articlePublished?.(article);
}
```

```ts
function publish(article: Article, notifier: Notifier) {
  article.publish();

  if (typeof notifier.articlePublished === 'function') {
    notifier.articlePublished(article);
  }
}
```

#### Correct

```ts
interface Notifier {
  articlePublished(article: Article): void;
}

class SilentNotifier implements Notifier {
  articlePublished(): void {}
}

function publish(article: Article, notifier: Notifier) {
  article.publish();
  notifier.articlePublished(article);
}
```

## Test files

The presets turn this rule off in test files and declaration files. In a test, checking that every player of a role
has the role's method is deliberate.

## When not to use it

An optional callback that a framework or library you do not own defines, such as a lifecycle hook it calls only when
present, is its contract to keep. Turn the rule off on that line with a comment that names the contract.
