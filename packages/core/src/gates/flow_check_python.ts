// The Python half of flow_check.ts, run with `python -I -c`. It reads [{path, content}] on stdin and only parses (ast.parse).
export const PYTHON_FLOW_SCRIPT = String.raw`
import ast, json, re, sys

SQL_TEXT = re.compile(r"\bSELECT\b[\s\S]*\bFROM\b|\bINSERT\s+INTO\b|\bUPDATE\s+\S+\s+SET\b|\bDELETE\s+FROM\b|\bWHERE\s+[\w.\"\[\]]+\s*(?:=|<|>|\bLIKE\b|\bIN\b)", re.I)
SQL_METHODS = {"execute", "executemany", "executescript", "exec_driver_sql", "query", "raw"}
CONSTANT_NAME = re.compile(r"^_?[A-Z][A-Z0-9_]*$")
FUNCTIONS = (ast.FunctionDef, ast.AsyncFunctionDef, ast.Lambda)

# A value is (built, constant, text, node)
MAX_TEXT = 4000
def clip(parts): return " ".join(parts)[:MAX_TEXT]
def const(text=""): return (False, True, text[:MAX_TEXT], None)
UNKNOWN = (False, False, "", None)

def join(parts, node):
    text = clip(p[2] for p in parts)
    for p in parts:
        if p[0]: return (True, False, text, p[3])
    if all(p[1] for p in parts): return const(text)
    return (True, False, text, node) if text.strip() else UNKNOWN

def scope_nodes(scope):
    stack = list(ast.iter_child_nodes(scope))
    while stack:
        node = stack.pop()
        if isinstance(node, FUNCTIONS): continue
        yield node
        stack.extend(ast.iter_child_nodes(node))

# One answer per variable, scope and number of assignments seen, so variables built from each other stay linear.
MEMO = {}

def evaluate(node, chain, seen):
    if isinstance(node, ast.Constant): return const(str(node.value))
    if isinstance(node, ast.Await): return evaluate(node.value, chain, seen)
    if isinstance(node, ast.JoinedStr):
        parts = [evaluate(v.value if isinstance(v, ast.FormattedValue) else v, chain, seen) for v in node.values]
        return join(parts, node) if parts else const()
    if isinstance(node, ast.BinOp) and isinstance(node.op, (ast.Add, ast.Mod)):
        right = node.right.elts if isinstance(node.op, ast.Mod) and isinstance(node.right, ast.Tuple) else [node.right]
        return join([evaluate(node.left, chain, seen)] + [evaluate(r, chain, seen) for r in right], node)
    if isinstance(node, ast.BinOp) and isinstance(node.op, ast.Mult):
        a, b = evaluate(node.left, chain, seen), evaluate(node.right, chain, seen)
        return const(a[2]) if a[1] else UNKNOWN
    if isinstance(node, ast.IfExp):
        a, b = evaluate(node.body, chain, seen), evaluate(node.orelse, chain, seen)
        if a[0] or b[0]: return a if a[0] else b
        return const(a[2] + " " + b[2]) if a[1] and b[1] else UNKNOWN
    if isinstance(node, ast.Call):
        f = node.func
        if isinstance(f, ast.Name) and f.id in ("int", "float", "len"): return const()
        if isinstance(f, ast.Name) and f.id == "text" and node.args: return evaluate(node.args[0], chain, seen)
        if isinstance(f, ast.Attribute) and f.attr == "format":
            return join([evaluate(f.value, chain, seen)] + [evaluate(a, chain, seen) for a in list(node.args) + [k.value for k in node.keywords]], node)
        if isinstance(f, ast.Attribute) and f.attr == "join" and node.args:
            a = node.args[0]
            if isinstance(a, (ast.GeneratorExp, ast.ListComp)) and isinstance(a.elt, ast.Constant): return const("?")
            if isinstance(a, ast.BinOp) and isinstance(a.op, ast.Mult) and evaluate(a.left, chain, seen)[1]: return const("?")
            if isinstance(a, ast.Name):
                items, is_list = [], False
                for n in scope_nodes(chain[-1]):
                    if isinstance(n, ast.Assign) and any(isinstance(t, ast.Name) and t.id == a.id for t in n.targets):
                        if not isinstance(n.value, ast.List): return UNKNOWN
                        is_list = True
                        items.extend(n.value.elts)
                    elif isinstance(n, ast.Call) and isinstance(n.func, ast.Attribute) and n.func.attr == "append" and isinstance(n.func.value, ast.Name) and n.func.value.id == a.id:
                        items.extend(n.args)
                values = [evaluate(e, chain, seen) for e in items]
                if is_list and all(v[1] for v in values): return const(" ".join(v[2] for v in values))
        return UNKNOWN
    if isinstance(node, (ast.List, ast.Tuple)):
        parts = [evaluate(e, chain, seen) for e in node.elts]
        return const(" ".join(p[2] for p in parts)) if all(p[1] for p in parts) else UNKNOWN
    if isinstance(node, ast.Name):
        for scope in reversed(chain):
            args = getattr(scope, "args", None)
            if args is not None and any(a.arg == node.id for a in args.posonlyargs + args.args + args.kwonlyargs): return UNKNOWN
            key = (node.id, id(scope))
            values, appended = [], []
            for n in scope_nodes(scope):
                if getattr(n, "lineno", 10**9) > node.lineno: continue
                if isinstance(n, (ast.Assign, ast.AnnAssign, ast.NamedExpr)) and n.value is not None:
                    targets = n.targets if isinstance(n, ast.Assign) else [n.target]
                    if any(isinstance(t, ast.Name) and t.id == node.id for t in targets): values.append(n.value)
                elif isinstance(n, ast.AugAssign) and isinstance(n.target, ast.Name) and n.target.id == node.id:
                    appended.append(n.value)
            if not values and not appended: continue
            if key in seen: return UNKNOWN
            memo_key = (node.id, id(scope), len(values), len(appended))
            if memo_key in MEMO: return MEMO[memo_key]
            nxt = seen | {key}
            vals = [evaluate(v, chain, nxt) for v in values]
            apps = [evaluate(v, chain, nxt) for v in appended]
            text = clip(v[2] for v in vals + apps)
            result = next(((True, False, text, v[3]) for v in vals + apps if v[0]), None)
            if result is None:
                result = next(((True, False, text, expr) for expr, v in zip(appended, apps) if not v[1] and text.strip()), None)
            if result is None:
                result = const(text) if all(v[1] for v in vals + apps) else UNKNOWN
            MEMO[memo_key] = result
            return result
        return const() if CONSTANT_NAME.match(node.id) else UNKNOWN
    return UNKNOWN

def sink(call):
    f = call.func
    if not isinstance(f, ast.Attribute): return None
    owner = f.value.id if isinstance(f.value, ast.Name) else ""
    if owner == "os" and f.attr in ("system", "popen"): return "shell"
    if owner == "subprocess":
        if f.attr in ("getoutput", "getstatusoutput"): return "shell"
        if any(k.arg == "shell" and isinstance(k.value, ast.Constant) and k.value.value is True for k in call.keywords): return "shell"
        return None
    return "sql" if f.attr in SQL_METHODS else None

def check(path, content):
    found = {}
    MEMO.clear()
    tree = ast.parse(content)
    def visit(node, chain):
        if isinstance(node, FUNCTIONS): chain = chain + [node]
        if isinstance(node, ast.Call) and node.args:
            kind = sink(node)
            if kind:
                v = evaluate(node.args[0], chain, frozenset())
                if v[0] and (kind == "shell" or SQL_TEXT.search(v[2])):
                    line = getattr(v[3], "lineno", node.lineno)
                    found[(line, kind)] = {"path": path, "line": line, "kind": kind}
        for child in ast.iter_child_nodes(node): visit(child, chain)
    visit(tree, [tree])
    return list(found.values())

out = []
for item in json.load(sys.stdin):
    try:
        out.extend(check(item["path"], item["content"]))
    except (SyntaxError, ValueError, RecursionError):
        out.append({"path": item["path"], "unread": True})
json.dump(out, sys.stdout)
`;
