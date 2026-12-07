import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["node_modules/**", ".ponder/**", "generated/**", "ponder-env.d.ts", "abis/**"] },
  ...tseslint.configs.recommended,
);
