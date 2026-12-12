import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { DEFAULT_SLASH_COMMANDS, matchSlashCommands, SlashCommandMenu } from "@/components/Chat/SlashCommandMenu";

it("keeps the alias in the same menu list used for keyboard selection", () => {
  const onPick = vi.fn();
  expect(matchSlashCommands(DEFAULT_SLASH_COMMANDS, "?")[0]?.name).toBe("help");
  render(<SlashCommandMenu query="RESET" active={0} onActiveChange={vi.fn()} onPick={onPick} />);
  fireEvent.click(screen.getByRole("option", { name: /\/clear/ }));
  expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ name: "clear" }));
});
