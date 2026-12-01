import { join } from 'node:path';
import {
  parseAndGenerateServices,
  simpleTraverse,
} from '@typescript-eslint/typescript-estree';
import ts from 'typescript';
import type { TypedSource } from '../source.ts';

/** A source with the types of a program that holds only this text, read from memory. */
export function typedSource(text: string): TypedSource {
  const file = join(process.cwd(), 'typed-source.ts').replaceAll('\\', '/');
  const host = ts.createCompilerHost({});
  const readSourceFile = host.getSourceFile.bind(host);
  const fileExists = host.fileExists.bind(host);

  host.getSourceFile = (name, ...rest) =>
    name === file
      ? ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true)
      : readSourceFile(name, ...rest);
  host.fileExists = (name) => name === file || fileExists(name);

  const program = ts.createProgram([file], {}, host);
  const { ast, services } = parseAndGenerateServices(text, {
    filePath: file,
    programs: [program],
    loc: true,
    range: true,
  });

  simpleTraverse(ast, { enter() {} }, true);

  return {
    file,
    text,
    ast,
    types: { program, esTreeNodeToTSNodeMap: services.esTreeNodeToTSNodeMap },
  };
}
