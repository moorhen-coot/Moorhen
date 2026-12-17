import { useDispatch, useSelector } from "react-redux";
import { useId } from "react";
import { RootState } from "../../../store/MoorhenReduxStore";
import { dismissErrorReport } from "../../../store/globalUISlice";
import { MoorhenButton } from "../../inputs";
import "./error-report-overlay.css";

const ISSUES_URL = "https://github.com/moorhen-coot/Moorhen/issues";

/**
 * The oldest error report (`globalUI.errorReports`) over the whole of Moorhen until it is closed, the others after
 * it: for errors the user has to know about, such as a session saved without a molecule or a map. Its details are
 * the errors themselves, for an issue on GitHub, as the error boundaries show them.
 */
export const ErrorReportOverlay = () => {
    const dispatch = useDispatch();
    const reports = useSelector((state: RootState) => state.globalUI.errorReports);
    const titleId = useId();
    const report = reports[0];
    if (!report) return null;
    const waiting = reports.length - 1;

    return (
        <div className="moorhen__error-report-backdrop">
            <div className="moorhen__error-report" role="alertdialog" aria-modal="true" aria-labelledby={titleId}>
                <h2 className="moorhen__error-report-title" id={titleId}>
                    {report.title}
                </h2>
                {report.messages.map((message, index) => (
                    <p key={index}>{message}</p>
                ))}
                {report.details.length > 0 && (
                    <>
                        <p>
                            You can post an{" "}
                            <a href={ISSUES_URL} target="_blank" rel="noopener noreferrer">
                                issue on GitHub
                            </a>{" "}
                            with the following error message:
                        </p>
                        <pre className="moorhen__error-report-details">{report.details.join("\n")}</pre>
                    </>
                )}
                <div className="moorhen__error-report-buttons">
                    <MoorhenButton variant="primary" onClick={() => dispatch(dismissErrorReport(report.id))}>
                        {waiting > 0 ? `OK (${waiting} more)` : "OK"}
                    </MoorhenButton>
                </div>
            </div>
        </div>
    );
};
