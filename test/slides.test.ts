import { beforeEach, describe, expect, it, vi } from "vitest";

const mockPresentations = {
  get: vi.fn(),
  create: vi.fn(),
  batchUpdate: vi.fn(),
  pages: { get: vi.fn() },
};

vi.mock("googleapis", () => ({
  google: {
    slides: vi.fn(() => ({ presentations: mockPresentations })),
  },
}));

const client = {} as never;

import {
  createImage,
  createPresentation,
  createSlide,
  createTextbox,
  deleteSlide,
  duplicateSlide,
  getPresentation,
  getSlidePage,
  moveSlide,
  replaceAllText,
} from "../src/services/slides.js";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("slides service", () => {
  it("getPresentation returns raw presentation", async () => {
    mockPresentations.get.mockResolvedValue({ data: { presentationId: "p1", title: "Deck" } });
    const result = await getPresentation(client, { presentationId: "p1" });
    expect(result.title).toBe("Deck");
    expect(mockPresentations.get).toHaveBeenCalledWith({ presentationId: "p1" });
  });

  it("getSlidePage fetches a page by id", async () => {
    mockPresentations.pages.get.mockResolvedValue({ data: { objectId: "page1" } });
    const result = await getSlidePage(client, { presentationId: "p1", pageObjectId: "page1" });
    expect(result.objectId).toBe("page1");
  });

  it("createPresentation creates with title", async () => {
    mockPresentations.create.mockResolvedValue({
      data: { presentationId: "p2", title: "New deck" },
    });
    const result = await createPresentation(client, { title: "New deck" });
    expect(result.presentationId).toBe("p2");
    expect(mockPresentations.create).toHaveBeenCalledWith({ requestBody: { title: "New deck" } });
  });

  it("replaceAllText replaces across the deck", async () => {
    mockPresentations.batchUpdate.mockResolvedValue({
      data: { replies: [{ replaceAllText: { occurrencesChanged: 3 } }] },
    });
    const result = await replaceAllText(client, {
      presentationId: "p1",
      find: "{{x}}",
      replace: "Y",
    });
    expect(result.occurrencesChanged).toBe(3);
    const body = mockPresentations.batchUpdate.mock.calls[0][0].requestBody;
    expect(body.requests[0].replaceAllText).toEqual({
      containsText: { text: "{{x}}", matchCase: true },
      replaceText: "Y",
    });
  });

  it("createSlide adds a blank slide and returns its id", async () => {
    mockPresentations.batchUpdate.mockResolvedValue({
      data: { replies: [{ createSlide: { objectId: "newslide1" } }] },
    });
    const result = await createSlide(client, { presentationId: "p1" });
    expect(result.objectId).toBe("newslide1");
    const body = mockPresentations.batchUpdate.mock.calls[0][0].requestBody;
    expect(body.requests[0].createSlide).toEqual({
      slideLayoutReference: { predefinedLayout: "BLANK" },
    });
  });

  it("deleteSlide removes a slide", async () => {
    mockPresentations.batchUpdate.mockResolvedValue({ data: { replies: [] } });
    const result = await deleteSlide(client, { presentationId: "p1", slideObjectId: "s3" });
    expect(result).toEqual({ deleted: true });
    const body = mockPresentations.batchUpdate.mock.calls[0][0].requestBody;
    expect(body.requests[0].deleteObject).toEqual({ objectId: "s3" });
  });

  it("propagates API errors", async () => {
    mockPresentations.get.mockRejectedValue(new Error("denied"));
    await expect(getPresentation(client, { presentationId: "p1" })).rejects.toThrow("denied");
  });

  it("duplicateSlide duplicates a slide and returns the new id", async () => {
    mockPresentations.batchUpdate.mockResolvedValue({
      data: { replies: [{ duplicateObject: { objectId: "dup1" } }] },
    });
    const result = await duplicateSlide(client, {
      presentationId: "p1",
      slideObjectId: "s1",
    });
    expect(result.objectId).toBe("dup1");
    const body = mockPresentations.batchUpdate.mock.calls[0][0].requestBody;
    expect(body.requests[0].duplicateObject).toEqual({ objectId: "s1" });
  });

  it("moveSlide confirms the expected post-move position from before and after decks", async () => {
    mockPresentations.batchUpdate.mockResolvedValue({ data: { replies: [{}] } });
    mockPresentations.get
      .mockResolvedValueOnce({ data: { slides: [{ objectId: "s1" }, { objectId: "s2" }] } })
      .mockResolvedValueOnce({ data: { slides: [{ objectId: "s2" }, { objectId: "s1" }] } });
    const result = await moveSlide(client, {
      presentationId: "p1",
      slideObjectId: "s2",
      insertionIndex: 0,
    });
    expect(result).toEqual({ slideObjectIds: ["s2"], position: 0 });
    expect(mockPresentations.get).toHaveBeenCalledTimes(2);
    expect(mockPresentations.get).toHaveBeenNthCalledWith(1, { presentationId: "p1" });
    expect(mockPresentations.get).toHaveBeenNthCalledWith(2, { presentationId: "p1" });
    const body = mockPresentations.batchUpdate.mock.calls[0][0].requestBody;
    expect(body.requests[0].updateSlidesPosition).toEqual({
      slideObjectIds: ["s2"],
      insertionIndex: 0,
    });
  });

  it("moveSlide shifts an insertion index after the pre-move index by one", async () => {
    mockPresentations.batchUpdate.mockResolvedValue({ data: { replies: [{}] } });
    mockPresentations.get
      .mockResolvedValueOnce({
        data: { slides: [{ objectId: "s1" }, { objectId: "s2" }, { objectId: "s3" }] },
      })
      .mockResolvedValueOnce({
        data: { slides: [{ objectId: "s2" }, { objectId: "s1" }, { objectId: "s3" }] },
      });
    const result = await moveSlide(client, {
      presentationId: "p1",
      slideObjectId: "s1",
      insertionIndex: 2,
    });
    expect(result).toEqual({ slideObjectIds: ["s1"], position: 1 });
  });

  it("moveSlide reports a missing pre-move slide accurately and sends no write", async () => {
    mockPresentations.get.mockResolvedValueOnce({ data: { slides: [{ objectId: "s1" }] } });
    const error = await moveSlide(client, {
      presentationId: "p1",
      slideObjectId: "missing",
      insertionIndex: 0,
    }).then(
      () => undefined,
      (cause: unknown) => cause,
    );
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toMatch(/not in the presentation; no change was sent/);
    expect((error as Error).message).not.toMatch(/may have moved/);
    expect(mockPresentations.batchUpdate).not.toHaveBeenCalled();
  });

  it("moveSlide throws when the readback shows the slide did not move", async () => {
    mockPresentations.batchUpdate.mockResolvedValue({ data: { replies: [{}] } });
    mockPresentations.get
      .mockResolvedValueOnce({ data: { slides: [{ objectId: "s1" }, { objectId: "s2" }] } })
      .mockResolvedValueOnce({ data: { slides: [{ objectId: "s1" }, { objectId: "s2" }] } });
    await expect(
      moveSlide(client, { presentationId: "p1", slideObjectId: "s2", insertionIndex: 0 }),
    ).rejects.toThrow(/unconfirmed/);
  });

  it("moveSlide returns a warning when the readback fails after the move", async () => {
    mockPresentations.batchUpdate.mockResolvedValue({ data: { replies: [{}] } });
    mockPresentations.get
      .mockResolvedValueOnce({ data: { slides: [{ objectId: "s1" }, { objectId: "s2" }] } })
      .mockRejectedValueOnce(new Error("readback failed"));
    const result = await moveSlide(client, {
      presentationId: "p1",
      slideObjectId: "s2",
      insertionIndex: 0,
    });
    expect(result).toEqual({
      slideObjectIds: ["s2"],
      position: null,
      warning: expect.stringMatching(/may be in effect/),
    });
  });

  it("createTextbox adds a text box with text", async () => {
    mockPresentations.batchUpdate.mockResolvedValue({
      data: { replies: [{ createShape: { objectId: "tb1" } }] },
    });
    const result = await createTextbox(client, {
      presentationId: "p1",
      pageObjectId: "page1",
      text: "Hello",
    });
    expect(result.objectId).toBe("tb1");
    const body = mockPresentations.batchUpdate.mock.calls[0][0].requestBody;
    expect(body.requests[0].createShape.shapeType).toBe("TEXT_BOX");
    expect(body.requests[0].createShape.elementProperties.pageObjectId).toBe("page1");
    expect(body.requests[0].createShape.objectId).toBe(body.requests[1].insertText.objectId);
    expect(body.requests[1].insertText).toMatchObject({
      insertionIndex: 0,
      text: "Hello",
    });
  });

  it("createTextbox without text sends only the shape request", async () => {
    mockPresentations.batchUpdate.mockResolvedValue({
      data: { replies: [{ createShape: { objectId: "tb-generated" } }] },
    });
    await createTextbox(client, { presentationId: "p1", pageObjectId: "page1" });
    const body = mockPresentations.batchUpdate.mock.calls[0][0].requestBody;
    expect(body.requests).toHaveLength(1);
  });

  it("createImage inserts an image by url", async () => {
    mockPresentations.batchUpdate.mockResolvedValue({
      data: { replies: [{ createImage: { objectId: "img1" } }] },
    });
    const result = await createImage(client, {
      presentationId: "p1",
      pageObjectId: "page1",
      url: "https://example.com/pic.png",
    });
    expect(result.objectId).toBe("img1");
    const body = mockPresentations.batchUpdate.mock.calls[0][0].requestBody;
    expect(body.requests[0].createImage.url).toBe("https://example.com/pic.png");
    expect(body.requests[0].createImage.elementProperties.pageObjectId).toBe("page1");
  });
});

describe("slides unconfirmed writes", () => {
  beforeEach(() => {
    mockPresentations.batchUpdate.mockResolvedValue({ data: {} });
  });

  it("replaceAllText throws when there is no reply", async () => {
    await expect(
      replaceAllText(client, { presentationId: "p1", find: "a", replace: "b" }),
    ).rejects.toThrow(/no reply/i);
  });

  it("createSlide throws when there is no reply", async () => {
    await expect(createSlide(client, { presentationId: "p1" })).rejects.toThrow(/no reply/i);
  });

  it("createSlide throws when the reply has no object id", async () => {
    mockPresentations.batchUpdate.mockResolvedValue({ data: { replies: [{ createSlide: {} }] } });
    await expect(createSlide(client, { presentationId: "p1" })).rejects.toThrow(/object id/i);
  });

  it("duplicateSlide throws when the reply has no object id", async () => {
    mockPresentations.batchUpdate.mockResolvedValue({
      data: { replies: [{ duplicateObject: {} }] },
    });
    await expect(
      duplicateSlide(client, { presentationId: "p1", slideObjectId: "s1" }),
    ).rejects.toThrow(/object id/i);
  });

  it("moveSlide throws when the readback does not contain the moved slide", async () => {
    mockPresentations.batchUpdate.mockResolvedValue({ data: { replies: [{}] } });
    mockPresentations.get
      .mockResolvedValueOnce({ data: { slides: [{ objectId: "s1" }, { objectId: "s2" }] } })
      .mockResolvedValueOnce({ data: { slides: [{ objectId: "s1" }] } });
    await expect(
      moveSlide(client, { presentationId: "p1", slideObjectId: "s2", insertionIndex: 0 }),
    ).rejects.toThrow(/unconfirmed/i);
  });

  it("createImage throws when the reply has no object id", async () => {
    mockPresentations.batchUpdate.mockResolvedValue({ data: { replies: [{ createImage: {} }] } });
    await expect(
      createImage(client, { presentationId: "p1", pageObjectId: "page1", url: "https://x/y.png" }),
    ).rejects.toThrow(/object id/i);
  });

  it("createTextbox throws when the shape reply is missing", async () => {
    await expect(
      createTextbox(client, { presentationId: "p1", pageObjectId: "page1" }),
    ).rejects.toThrow(/no reply/i);
  });
});
