#!/usr/bin/env python3
# Plan 5B v1.2-C — semantic diff classifier for openapi-generator output.
#
# Bash's line-level diff is good enough for TypeScript and Go, but
# openapi-generator's Python emit uses redundant "manifest" lines
# (`__properties: ClassVar[List[str]] = [...]`, `if value not in
# set([...])`, `raise ValueError("must be one of enum values (...)")`)
# that re-write whenever ANY field or enum value changes. A simple
# `<` vs `>` line counter would false-flag pure-additive changes as
# breaking.
#
# This helper takes two file paths (snapshot, current) and prints
# one of:
#   ADDITIVE <count>   — current is a strict superset of snapshot
#   REMOVING <reason>  — current dropped or renamed something in snapshot
#   UNCHANGED          — no semantic difference
#
# Exits 0 always; the bash caller reads stdout.
#
# Supports: .py, .ts, .go. Falls back to "use line diff" for other
# extensions by exiting with code 2 (caller should then trust its own
# line-based classifier).

from __future__ import annotations

import ast
import re
import sys
from pathlib import Path


def extract_python_schema(path: Path) -> dict[str, object]:
	"""Pull the schema-relevant bits out of an openapi-generator Python file.

	Returns a dict with:
	  fields: dict[ClassName -> dict[field-name -> annotation-text]]
	  enums:  dict[ClassName.<field>_validate_enum -> set[enum_value]]
	"""
	src = path.read_text()
	try:
		tree = ast.parse(src)
	except SyntaxError:
		return {"_parse_failed": True, "fields": {}, "enums": {}}

	fields: dict[str, dict[str, str]] = {}
	enums: dict[str, set[str]] = {}

	for node in ast.walk(tree):
		if isinstance(node, ast.ClassDef):
			class_fields: dict[str, str] = {}
			for stmt in node.body:
				# Annotated assignments like `donor_email: StrictStr`
				if isinstance(stmt, ast.AnnAssign) and isinstance(stmt.target, ast.Name):
					name = stmt.target.id
					# Skip the redundant __properties manifest itself —
					# we have the real field list from the AST already.
					if name == "__properties":
						continue
					class_fields[name] = ast.unparse(stmt.annotation)

				# `<field>_validate_enum` validators living inside the
				# class body. We pluck the enum vocabulary out of the
				# function source so we can compare set membership.
				if isinstance(stmt, ast.FunctionDef) and stmt.name.endswith("_validate_enum"):
					fn_src = ast.unparse(stmt)
					inner = re.search(
						r"if\s+value\s+not\s+in\s+set\(\[([^\]]*)\]\)",
						fn_src,
					)
					if inner:
						values: set[str] = set()
						for tok in re.finditer(r"['\"]([^'\"]+)['\"]", inner.group(1)):
							values.add(tok.group(1))
						enums[f"{node.name}.{stmt.name}"] = values

			if class_fields:
				fields[node.name] = class_fields

	return {"fields": fields, "enums": enums}


def extract_typescript_schema(path: Path) -> dict[str, object]:
	"""Pull schema bits from openapi-generator TypeScript-axios output.

	openapi-generator emits one `export interface` per model, plus
	`export const ModelXEnum = {...}` blocks. We extract:
	  fields:    dict[interface-name -> dict[field-name -> type-text]]
	  enums:     dict[enum-name -> set[enum-value]]
	  endpoints: set[function-name]  (for api/*.ts files — the typed
	             callable surface of the SDK)
	"""
	src = path.read_text()

	fields: dict[str, dict[str, str]] = {}
	for iface_match in re.finditer(
		r"export\s+interface\s+(\w+)\s*\{([^}]*)\}",
		src,
		re.DOTALL,
	):
		iface_name = iface_match.group(1)
		body = iface_match.group(2)
		iface_fields: dict[str, str] = {}
		for field_match in re.finditer(
			r"^\s*'?(\w+)'?(\??):\s*([^;\n]+);?",
			body,
			re.MULTILINE,
		):
			field_name = field_match.group(1)
			optional_marker = field_match.group(2) or ""
			field_type = field_match.group(3).strip()
			iface_fields[field_name] = f"{optional_marker}: {field_type}"
		if iface_fields:
			fields[iface_name] = iface_fields

	enums: dict[str, set[str]] = {}
	for enum_match in re.finditer(
		r"export\s+const\s+(\w+Enum)\s*=\s*\{([^}]*)\}\s*as\s+const",
		src,
		re.DOTALL,
	):
		enum_name = enum_match.group(1)
		body = enum_match.group(2)
		values: set[str] = set()
		for value_match in re.finditer(r"['\"]([^'\"]+)['\"]", body):
			values.add(value_match.group(1))
		enums[enum_name] = values

	endpoints: set[str] = set()
	# openapi-generator-cli emits `<lower>Api` classes with one method
	# per endpoint plus a paired `<endpoint>Raw` helper.
	for fn_match in re.finditer(
		r"\b(public|async)\s+([a-z][\w]*)\s*\(",
		src,
	):
		endpoints.add(fn_match.group(2))

	return {"fields": fields, "enums": enums, "endpoints": endpoints}


def extract_go_schema(path: Path) -> dict[str, object]:
	"""Pull schema bits from openapi-generator Go output.

	openapi-generator Go emits one struct per model (`type ModelX
	struct { ... }`) with named exported fields, plus optional getter
	helpers. We extract the field-set per struct.
	"""
	src = path.read_text()

	fields: dict[str, dict[str, str]] = {}
	for struct_match in re.finditer(
		r"type\s+(\w+)\s+struct\s*\{([^}]*)\}",
		src,
		re.DOTALL,
	):
		struct_name = struct_match.group(1)
		body = struct_match.group(2)
		struct_fields: dict[str, str] = {}
		for field_match in re.finditer(
			r"^\s*([A-Z]\w*)\s+(\*?[\w\[\].]+)\s+`",
			body,
			re.MULTILINE,
		):
			field_name = field_match.group(1)
			field_type = field_match.group(2).strip()
			struct_fields[field_name] = field_type
		if struct_fields:
			fields[struct_name] = struct_fields

	return {"fields": fields, "enums": {}}


def classify(snapshot: Path, current: Path) -> tuple[str, str]:
	ext = snapshot.suffix.lower()

	if ext == ".py":
		old = extract_python_schema(snapshot)
		new = extract_python_schema(current)
	elif ext == ".ts":
		old = extract_typescript_schema(snapshot)
		new = extract_typescript_schema(current)
	elif ext == ".go":
		old = extract_go_schema(snapshot)
		new = extract_go_schema(current)
	else:
		return ("FALLBACK", f"unsupported extension: {ext}")

	# Field-set comparison.
	additions = 0
	removals: list[str] = []

	old_fields = old.get("fields", {})
	new_fields = new.get("fields", {})

	# Two shapes: flat dict[name -> type] (Python) vs nested
	# dict[interface -> dict[name -> type]] (TS / Go). Normalise.
	def normalise(maybe_nested: object) -> dict[str, dict[str, str]]:
		if not isinstance(maybe_nested, dict):
			return {}
		# Detect flat vs nested: peek at the first value.
		first = next(iter(maybe_nested.values()), None)
		if isinstance(first, dict):
			return {k: dict(v) for k, v in maybe_nested.items() if isinstance(v, dict)}
		# Flat — wrap under a synthetic top-level key.
		return {"_root": dict(maybe_nested)}

	old_norm = normalise(old_fields)
	new_norm = normalise(new_fields)

	# Containers in snapshot that disappeared from current = removed.
	for container_name in old_norm:
		if container_name not in new_norm:
			removals.append(f"removed type/struct: {container_name}")
			continue
		old_container = old_norm[container_name]
		new_container = new_norm[container_name]
		for field_name, old_type in old_container.items():
			if field_name not in new_container:
				removals.append(f"removed field: {container_name}.{field_name}")
			elif new_container[field_name] != old_type:
				# Type change is treated as removal of the old typing
				# (clients pinned to it would break).
				removals.append(
					f"retyped field: {container_name}.{field_name} "
					f"({old_type!r} -> {new_container[field_name]!r})"
				)
		for field_name in new_container:
			if field_name not in old_container:
				additions += 1
	# Containers added wholesale in current = additive.
	for container_name in new_norm:
		if container_name not in old_norm:
			# All fields in the new container are additions.
			additions += len(new_norm[container_name])

	# Enum-set comparison.
	old_enums = old.get("enums", {}) or {}
	new_enums = new.get("enums", {}) or {}
	for enum_name, old_values in old_enums.items():
		if enum_name not in new_enums:
			removals.append(f"removed enum: {enum_name}")
			continue
		new_values = new_enums[enum_name]
		dropped = set(old_values) - set(new_values)
		added = set(new_values) - set(old_values)
		if dropped:
			removals.append(
				f"removed enum value(s) from {enum_name}: {sorted(dropped)}"
			)
		additions += len(added)
	for enum_name in new_enums:
		if enum_name not in old_enums:
			additions += len(new_enums[enum_name])

	# Endpoint-set comparison (TypeScript api/*.ts only).
	old_endpoints = old.get("endpoints", set()) or set()
	new_endpoints = new.get("endpoints", set()) or set()
	if isinstance(old_endpoints, set) and isinstance(new_endpoints, set):
		dropped_eps = old_endpoints - new_endpoints
		added_eps = new_endpoints - old_endpoints
		if dropped_eps:
			removals.append(
				f"removed endpoint method(s): {sorted(dropped_eps)}"
			)
		additions += len(added_eps)

	if removals:
		return ("REMOVING", "; ".join(removals))
	if additions > 0:
		return ("ADDITIVE", str(additions))
	return ("UNCHANGED", "0")


def main() -> int:
	if len(sys.argv) != 3:
		print("usage: _classify_diff.py <snapshot> <current>", file=sys.stderr)
		return 64
	snapshot = Path(sys.argv[1])
	current = Path(sys.argv[2])
	if not snapshot.is_file():
		print(f"snapshot not found: {snapshot}", file=sys.stderr)
		return 65
	if not current.is_file():
		print(f"current not found: {current}", file=sys.stderr)
		return 65
	verdict, detail = classify(snapshot, current)
	print(f"{verdict} {detail}")
	return 0


if __name__ == "__main__":
	sys.exit(main())
