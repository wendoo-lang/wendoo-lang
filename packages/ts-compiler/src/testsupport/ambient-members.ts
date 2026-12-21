import ts from "typescript";

/**
 * One thing the global scope of an ambient declaration offers a TypeScript
 * author: a member (a top-level `declare var`, `declare function` or `type`
 * alias; one member of a top-level `interface`, or the interface itself when
 * it has no members; one member of the type literal a `declare var` is typed
 * with), or a parameter a call of such a member can leave out.
 */
export interface AmbientMember {
  /**
   * The key, made from the declaration's own names. A member: `NaN`, `parseInt`
   * and `Partial` for top-level declarations; `Math.abs` and `String.length` for
   * a named interface member; `StringConstructor.(call)`, `MapConstructor.(new)`
   * and `String.[index]` for a call, construct and index signature;
   * `String.[Symbol.iterator]` for a member with a computed name; `ThisType` for
   * an interface with no members. A member of a `declare var`'s type literal is
   * owned by the variable's name, as `Promise.(new)`. Overloads of one name
   * share one key. A parameter: the member's key and the parameter's
   * name, as `Array.indexOf(fromIndex)` and `MapConstructor.(new)(entries)`.
   */
  key: string;
  /** Whether the key is a member's or a parameter's. */
  kind: "member" | "parameter";
  /**
   * The name an author writes to reach the member (`abs`, `NaN`, `Partial`;
   * for a parameter key, its member's name), or `undefined` for a signature or
   * a computed name, which a source reaches without spelling it.
   */
  name: string | undefined;
}

type Signature =
  | ts.MethodSignature
  | ts.CallSignatureDeclaration
  | ts.ConstructSignatureDeclaration
  | ts.FunctionDeclaration;

function memberKeyAndName(owner: string, member: ts.TypeElement): { key: string; name: string | undefined } {
  if (ts.isCallSignatureDeclaration(member)) {
    return { key: `${owner}.(call)`, name: undefined };
  }
  if (ts.isConstructSignatureDeclaration(member)) {
    return { key: `${owner}.(new)`, name: undefined };
  }
  if (ts.isIndexSignatureDeclaration(member)) {
    return { key: `${owner}.[index]`, name: undefined };
  }
  const name = member.name;
  if (name !== undefined && ts.isComputedPropertyName(name)) {
    return { key: `${owner}.[${name.expression.getText()}]`, name: undefined };
  }
  if (name !== undefined && (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name))) {
    return { key: `${owner}.${name.text}`, name: name.text };
  }
  throw new Error(`ambient member of ${owner} has a name the walk does not read: ${member.getText()}`);
}

function isSignature(node: ts.Node): node is Signature {
  return (
    ts.isMethodSignature(node) ||
    ts.isCallSignatureDeclaration(node) ||
    ts.isConstructSignatureDeclaration(node) ||
    ts.isFunctionDeclaration(node)
  );
}

/**
 * The names of the parameters a call of a member with these overloads can
 * leave out, in declaration order: a parameter declared optional or rest in
 * any overload, or one that some overload does not have. Overloads are taken
 * together by parameter name.
 */
function omittableParameters(overloads: readonly Signature[]): string[] {
  const names: string[] = [];
  const omittable = new Set<string>();
  const perOverload = overloads.map((sig) => {
    const own = new Set<string>();
    for (const p of sig.parameters) {
      const name = ts.isIdentifier(p.name) ? p.name.text : p.name.getText();
      own.add(name);
      if (!names.includes(name)) {
        names.push(name);
      }
      if (p.questionToken !== undefined || p.dotDotDotToken !== undefined) {
        omittable.add(name);
      }
    }
    return own;
  });
  for (const name of names) {
    if (perOverload.some((own) => !own.has(name))) {
      omittable.add(name);
    }
  }
  return names.filter((name) => omittable.has(name));
}

/**
 * Every member the global scope of `declarationText` offers, and every
 * parameter a call of one can leave out (see `AmbientMember`), one entry per
 * key, in declaration order with a member's parameters after it. An interface
 * with no members gives one key, its own name; a `declare var` typed with a
 * type literal gives its own key and one per member of the literal. Statements
 * inside `declare module "..."` blocks are not read.
 *
 * This is a programmatic walk, and its justification is the class of defect it
 * catches that no fixed list can: a member, or a parameter of a member, that
 * the declaration offers and whose state nobody has recorded. Such a member or
 * parameter appears the moment one is added to the declaration, and a
 * hand-kept list would not see it. The walk decides only which keys must have
 * an entry; it produces no source to compile and no value to expect.
 */
export function ambientMembers(declarationText: string): AmbientMember[] {
  const file = ts.createSourceFile("ambient.d.ts", declarationText, ts.ScriptTarget.Latest, true);
  const members = new Map<string, { name: string | undefined; overloads: Signature[] }>();
  const add = (key: string, name: string | undefined, node: ts.Node): void => {
    let entry = members.get(key);
    if (entry === undefined) {
      entry = { name, overloads: [] };
      members.set(key, entry);
    }
    if (isSignature(node)) {
      entry.overloads.push(node);
    }
  };
  for (const statement of file.statements) {
    if (ts.isVariableStatement(statement)) {
      for (const decl of statement.declarationList.declarations) {
        if (ts.isIdentifier(decl.name)) {
          add(decl.name.text, decl.name.text, decl);
          if (decl.type !== undefined && ts.isTypeLiteralNode(decl.type)) {
            for (const member of decl.type.members) {
              const { key, name } = memberKeyAndName(decl.name.text, member);
              add(key, name, member);
            }
          }
        }
      }
    } else if (ts.isFunctionDeclaration(statement) && statement.name) {
      add(statement.name.text, statement.name.text, statement);
    } else if (ts.isTypeAliasDeclaration(statement)) {
      add(statement.name.text, statement.name.text, statement);
    } else if (ts.isInterfaceDeclaration(statement)) {
      if (statement.members.length === 0) {
        add(statement.name.text, statement.name.text, statement);
      }
      for (const member of statement.members) {
        const { key, name } = memberKeyAndName(statement.name.text, member);
        add(key, name, member);
      }
    }
  }
  const out: AmbientMember[] = [];
  for (const [key, { name, overloads }] of members) {
    out.push({ key, kind: "member", name });
    for (const param of omittableParameters(overloads)) {
      out.push({ key: `${key}(${param})`, kind: "parameter", name });
    }
  }
  return out;
}
