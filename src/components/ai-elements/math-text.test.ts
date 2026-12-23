import { expect, it } from "vitest";
import { withMath } from "./math-text";

it("turns every way of writing maths into the one that is drawn", () => {
  expect(withMath("so \\(a^2\\) and $x_1$ here")).toBe("so $$a^2$$ and $$x_1$$ here");
  expect(withMath("\\[\n a = b \n\\]")).toBe("$$\na = b\n$$");
  expect(withMath("the value $n$.")).toBe("the value $$n$$.");
  expect(withMath("$$a$$")).toBe("$$a$$");
});

it("leaves money, variables and code alone", () => {
  for (const s of ["it costs $5 and $6", "from $5 a+b to $6", "$HOME/bin:$PATH", "echo `$x_1 = $y_2`", "```sh\nA=$x_1$y\n\\(a\\)\n```\ntext", "between $10 and $20 = cheap"]) expect(withMath(s)).toBe(s);
  expect(withMath("```\n$a_1$\n```\n$b_1$\n")).toBe("```\n$a_1$\n```\n$$b_1$$\n");
});
