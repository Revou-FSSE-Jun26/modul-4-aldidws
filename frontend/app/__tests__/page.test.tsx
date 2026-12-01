import { render, screen } from "@testing-library/react";
import BoardsPage from "@/app/boards/page";
import BoardDetailPage from "@/app/boards/[id]/page";

// The pages must not read server cookies; importing next/headers fails the test.
jest.mock("next/headers", () => {
  throw new Error("pages must not import next/headers");
});
jest.mock("next/navigation", () => ({
  redirect: jest.fn(),
  useRouter: jest.fn(() => ({ push: jest.fn(), replace: jest.fn() })),
  usePathname: jest.fn(() => "/boards"),
  useSearchParams: jest.fn(() => ({ get: jest.fn() })),
}));
jest.mock("@/context/AuthContext", () => ({
  useAuth: jest.fn(() => ({
    currentUser: null,
    token: null,
    isLoading: false,
    login: jest.fn(),
    logout: jest.fn(),
    updateProfile: jest.fn(),
  })),
}));
jest.mock("@/components/board/BoardsGrid", () => ({
  BoardsGrid: () => <div>boards grid</div>,
}));
jest.mock("@/components/board/BoardDetailView", () => ({
  BoardDetailView: ({ boardId }: { boardId: string }) => (
    <div>board detail {boardId}</div>
  ),
}));

describe("page shells", () => {
  it("boards page renders the heading and the boards grid", () => {
    render(<BoardsPage />);
    expect(
      screen.getByRole("heading", { name: "Boards" }),
    ).toBeInTheDocument();
    expect(screen.getByText("boards grid")).toBeInTheDocument();
  });

  it("board detail passes the awaited route id to the view", async () => {
    render(await BoardDetailPage({ params: Promise.resolve({ id: "b-1" }) }));
    expect(screen.getByText("board detail b-1")).toBeInTheDocument();
  });
});
