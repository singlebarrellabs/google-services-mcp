import type { Auth, slides_v1 } from "googleapis";
import { google } from "googleapis";
import {
  createImageObjectIdFromReplies,
  createImageRequest,
  createShapeObjectIdFromReplies,
  createSlideObjectIdFromReplies,
  createSlideRequest,
  deleteObjectRequest,
  duplicateObjectRequest,
  duplicateSlideObjectIdFromReplies,
  replaceAllTextFromReplies,
  replaceAllTextRequest,
  slideIndexFromPresentation,
  textboxRequests,
  updateSlidesPositionRequest,
} from "../util/workspace-requests.js";

export interface GetPresentationArgs {
  presentationId: string;
}

export interface ReplaceAllTextArgs {
  presentationId: string;
  find: string;
  replace: string;
  matchCase?: boolean;
}

export async function getPresentation(
  client: Auth.OAuth2Client,
  { presentationId }: GetPresentationArgs,
): Promise<slides_v1.Schema$Presentation> {
  const slides = google.slides({ version: "v1", auth: client });
  const res = await slides.presentations.get({ presentationId });
  return res.data;
}

export async function getSlidePage(
  client: Auth.OAuth2Client,
  { presentationId, pageObjectId }: GetPresentationArgs & { pageObjectId: string },
): Promise<slides_v1.Schema$Page> {
  const slides = google.slides({ version: "v1", auth: client });
  const res = await slides.presentations.pages.get({ presentationId, pageObjectId });
  return res.data;
}

export async function createPresentation(
  client: Auth.OAuth2Client,
  { title }: { title: string },
): Promise<slides_v1.Schema$Presentation> {
  const slides = google.slides({ version: "v1", auth: client });
  const res = await slides.presentations.create({ requestBody: { title } });
  return res.data;
}

export async function replaceAllText(
  client: Auth.OAuth2Client,
  { presentationId, find, replace, matchCase }: ReplaceAllTextArgs,
): Promise<slides_v1.Schema$ReplaceAllTextResponse> {
  const slides = google.slides({ version: "v1", auth: client });
  const res = await slides.presentations.batchUpdate({
    presentationId,
    requestBody: { requests: [replaceAllTextRequest({ find, replace, matchCase })] },
  });
  return replaceAllTextFromReplies(res.data.replies);
}

export async function createSlide(
  client: Auth.OAuth2Client,
  { presentationId }: GetPresentationArgs,
): Promise<slides_v1.Schema$CreateSlideResponse> {
  const slides = google.slides({ version: "v1", auth: client });
  const res = await slides.presentations.batchUpdate({
    presentationId,
    requestBody: { requests: [createSlideRequest()] },
  });
  return { objectId: createSlideObjectIdFromReplies(res.data.replies) };
}

export async function deleteSlide(
  client: Auth.OAuth2Client,
  { presentationId, slideObjectId }: GetPresentationArgs & { slideObjectId: string },
): Promise<{ deleted: boolean }> {
  const slides = google.slides({ version: "v1", auth: client });
  await slides.presentations.batchUpdate({
    presentationId,
    requestBody: { requests: [deleteObjectRequest(slideObjectId)] },
  });
  return { deleted: true };
}

export type BatchUpdateArgs = {
  presentationId: string;
  requests: slides_v1.Schema$Request[];
};

export async function batchUpdatePresentation(
  client: Auth.OAuth2Client,
  { presentationId, requests }: BatchUpdateArgs,
): Promise<slides_v1.Schema$BatchUpdatePresentationResponse> {
  const slides = google.slides({ version: "v1", auth: client });
  const res = await slides.presentations.batchUpdate({ presentationId, requestBody: { requests } });
  return res.data;
}

export interface DuplicateSlideArgs {
  presentationId: string;
  slideObjectId: string;
}

export async function duplicateSlide(
  client: Auth.OAuth2Client,
  { presentationId, slideObjectId }: DuplicateSlideArgs,
): Promise<{ objectId?: string | null }> {
  const slides = google.slides({ version: "v1", auth: client });
  const res = await slides.presentations.batchUpdate({
    presentationId,
    requestBody: { requests: [duplicateObjectRequest(slideObjectId)] },
  });
  return { objectId: duplicateSlideObjectIdFromReplies(res.data.replies) };
}

export interface MoveSlideArgs {
  presentationId: string;
  slideObjectId: string;
  insertionIndex: number;
}

export async function moveSlide(
  client: Auth.OAuth2Client,
  { presentationId, slideObjectId, insertionIndex }: MoveSlideArgs,
): Promise<{ slideObjectIds: string[]; position: number }> {
  const slides = google.slides({ version: "v1", auth: client });
  await slides.presentations.batchUpdate({
    presentationId,
    requestBody: { requests: [updateSlidesPositionRequest(slideObjectId, insertionIndex)] },
  });
  // Google Slides returns an empty reply for updateSlidesPosition, so read the
  // deck back to confirm where the slide landed. The result reports that
  // post-move position under `position`, not the request's insertionIndex,
  // because the request index is interpreted against the arrangement before
  // the move:
  // https://developers.google.com/workspace/slides/api/reference/rest/v1/presentations/request#UpdateSlidesPositionRequest
  const presentation = await slides.presentations.get({ presentationId });
  const position = slideIndexFromPresentation(presentation.data, slideObjectId);
  return { slideObjectIds: [slideObjectId], position };
}

export interface CreateTextboxArgs {
  presentationId: string;
  pageObjectId: string;
  text?: string;
  width?: number;
  height?: number;
  x?: number;
  y?: number;
}

export async function createTextbox(
  client: Auth.OAuth2Client,
  { presentationId, pageObjectId, text, width, height, x, y }: CreateTextboxArgs,
): Promise<{ objectId?: string }> {
  const slides = google.slides({ version: "v1", auth: client });
  const { objectId, requests } = textboxRequests({ pageObjectId, text, width, height, x, y });
  const res = await slides.presentations.batchUpdate({
    presentationId,
    requestBody: { requests },
  });
  return { objectId: createShapeObjectIdFromReplies(res.data.replies, objectId) };
}

export interface CreateImageArgs {
  presentationId: string;
  pageObjectId: string;
  url: string;
  width?: number;
  height?: number;
  x?: number;
  y?: number;
}

export async function createImage(
  client: Auth.OAuth2Client,
  { presentationId, pageObjectId, url, width, height, x, y }: CreateImageArgs,
): Promise<{ objectId?: string | null }> {
  const slides = google.slides({ version: "v1", auth: client });
  const res = await slides.presentations.batchUpdate({
    presentationId,
    requestBody: { requests: [createImageRequest({ pageObjectId, url, width, height, x, y })] },
  });
  return { objectId: createImageObjectIdFromReplies(res.data.replies) };
}
