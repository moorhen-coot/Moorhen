import type { ErrorReport } from "../store/globalUISlice";
import { guid } from "./utils";

/** An error as text, for an error report's details (a worker's failure says what the worker said) */
export const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** An error report (shown over the whole of Moorhen, ErrorReportOverlay) for one error */
export const errorReportOf = (title: string, message: string, error: unknown): ErrorReport => ({
    id: guid(),
    title,
    messages: [message],
    details: [errorText(error)],
});
