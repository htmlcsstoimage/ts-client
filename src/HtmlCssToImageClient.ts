import type {IHtmlCssToImageClient} from "./IHtmlCssToImageClient.js";
import {CreateTemplatedImageRequest, TemplatedBatchImageOptions} from "./types/request.js";
import type {
    BaseCreateImageRequest,
    CreateHtmlCssImageRequest,
    CreateHtmlCssRecordingRequest,
    CreateUrlImageRequest,
    CreateUrlRecordingRequest,
    PDFOptions,
    PdfValueInput,
    RenderImageFormat,
} from "./types/request.js";
import type {
    CreateImageBatchResponse,
    CreateImageErrorResponse,
    CreateImageResponse,
    CreateRecordingBatchResponse,
    CreateRecordingResponse,
    DeleteImageResponse,
    DeleteRecordingResponse,
    RecordingStatusResponse,
} from "./types/response.js";
import {knownRecordingStatuses} from "./types/recording.js";
import * as crypto from 'node:crypto';

export type FetchFunction = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

interface InternalPDFOptions {
    print_background?: boolean;
    scale?: number;
    margins?: string[];
    page_height?: string;
    page_width?: string;
}

type InternalBaseCreateRequest = Omit<BaseCreateImageRequest, 'pdf_options'> & {
    pdf_options?: InternalPDFOptions;
};

type InternalCreateHtmlCssImageRequest = InternalBaseCreateRequest & {
    html: string;
    css?: string;
    google_fonts?: string;
};

type InternalCreateHtmlCssImageRequestWithOptionalHtml = InternalBaseCreateRequest & {
    html?: string;
    css?: string;
    google_fonts?: string;
};

type InternalCreateUrlImageRequest = InternalBaseCreateRequest & {
    url: string;
    css?: string;
    headers?: Record<string, string>;
    additional_header_origins?: string[];
    include_headers_on_subrequests?: boolean;
    identify_as_hcti?: boolean;
    full_screen?: boolean;
    block_consent_banners?: boolean;
};

type InternalCreateUrlImageRequestWithOptionalUrl = InternalBaseCreateRequest & {
    url?: string;
    css?: string;
    headers?: Record<string, string>;
    additional_header_origins?: string[];
    include_headers_on_subrequests?: boolean;
    identify_as_hcti?: boolean;
    full_screen?: boolean;
    block_consent_banners?: boolean;
};

export class HtmlCssToImageClient implements IHtmlCssToImageClient {

    private readonly apiId: string;
    private readonly apiKey: string;
    private readonly baseUrl: string = 'https://hcti.io';
    private readonly authHeader: string;

    private readonly fetch: FetchFunction;

    constructor(apiId: string, apiKey: string, customFetch?: FetchFunction) {
        const fetchImpl = customFetch || (typeof fetch !== 'undefined' ? fetch : undefined);
        if (!fetchImpl) {
            throw new Error(
                "The 'fetch' API is not available in this environment. " +
                "Please provide a fetch implementation (like node-fetch or undici) in the constructor."
            );
        }
        this.fetch = fetchImpl;
        this.apiId = apiId;
        this.apiKey = apiKey;
        const auth = Buffer.from(`${this.apiId}:${this.apiKey}`).toString('base64');
        this.authHeader = `Basic ${auth}`;
    }

    static fromEnv(): HtmlCssToImageClient {
        const id =  process.env.HCTI_API_ID;
        const key = process.env.HCTI_API_KEY;

        if (!id || !key) {
            throw new Error("Missing environment variables HCTI_API_ID or HCTI_API_KEY");
        }

        return new HtmlCssToImageClient(id, key);
    }


    async createImage(request: CreateHtmlCssImageRequest | CreateUrlImageRequest | CreateTemplatedImageRequest): Promise<CreateImageResponse> {
        const internal_request = this.mapToInternal(request, false);

        const response = await this.fetch(`${this.baseUrl}/v1/image`, {
            method: 'POST',
            headers: {
                'Authorization': this.authHeader,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify(internal_request),
        });
        return await this.responseToType<CreateImageResponse>(response);


    }

    /** Create an HTML/CSS or URL recording. The returned recording_url can be embedded or requested directly and waits until the recording is ready.
     * @see https://docs.htmlcsstoimage.com/getting-started/recordings/
     */
    async createRecording(request: CreateHtmlCssRecordingRequest | CreateUrlRecordingRequest): Promise<CreateRecordingResponse> {
        const internal_request = this.mapRecordingToInternal(request, false);
        const response = await this.fetch(`${this.baseUrl}/v1/recording`, {
            method: 'POST',
            headers: {
                'Authorization': this.authHeader,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify(internal_request),
        });
        return await this.responseToType<CreateRecordingResponse>(response);
    }

    /** Create a new recording for each variation, inheriting omitted options from the defaults. */
    async createRecordingBatch<T extends CreateHtmlCssRecordingRequest | CreateUrlRecordingRequest>(
        variations: T[],
        default_options?: T,
    ): Promise<CreateRecordingBatchResponse> {
        if (variations.length === 0) {
            return {success: true, recordings: []};
        }
        const response = await this.fetch(`${this.baseUrl}/v1/recording/batch`, {
            method: 'POST',
            headers: {'Authorization': this.authHeader, 'Content-Type': 'application/json'},
            body: JSON.stringify({
                variations: variations.map(variation => this.mapRecordingToInternal(variation, true)),
                default_options: default_options && this.mapRecordingToInternal(default_options, true),
            }),
        });
        return await this.responseToType<CreateRecordingBatchResponse>(response);
    }

    /** Fetch the current recording status once. HTTP 200 and 202 both return status information. Unrecognized statuses are returned as unknown.
     * @see https://docs.htmlcsstoimage.com/management-api/recordings/
     */
    async fetchRecordingStatus(recordingId: string): Promise<RecordingStatusResponse> {
        const response = await this.fetch(`${this.baseUrl}/v1/recordings/${recordingId}/status`, {
            method: 'GET',
            headers: {'Authorization': this.authHeader},
        });
        const result = await this.responseToType<RecordingStatusResponse>(response);
        if (result.success && !(knownRecordingStatuses as readonly string[]).includes(result.status)) {
            result.status = 'unknown';
        }
        return result;
    }

    /** Delete a recording and clear its media from the CDN. */
    async deleteRecording(recordingId: string): Promise<DeleteRecordingResponse> {
        const response = await this.fetch(`${this.baseUrl}/v1/recordings/${recordingId}`, {
            method: 'DELETE',
            headers: {'Authorization': this.authHeader},
        });
        return await this.responseToDeleteResponse(response);
    }

    /** Delete multiple recordings in one API call. An empty list succeeds without a request. */
    async deleteRecordingBatch(recordingIds: readonly string[]): Promise<DeleteRecordingResponse> {
        if (recordingIds.length === 0) {
            return {success: true};
        }
        const response = await this.fetch(`${this.baseUrl}/v1/recordings/batch`, {
            method: 'DELETE',
            headers: {
                'Authorization': this.authHeader,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({ids: recordingIds}),
        });
        return await this.responseToDeleteResponse(response);
    }

    async deleteImage(imageId: string): Promise<DeleteImageResponse> {
        const response = await this.fetch(`${this.baseUrl}/v1/image/${encodeURIComponent(imageId)}`, {
            method: 'DELETE',
            headers: {
                'Authorization': this.authHeader,
            },
        });

        return await this.responseToDeleteResponse(response);
    }

    async deleteImageBatch(imageIds: readonly string[]): Promise<DeleteImageResponse> {
        if (imageIds.length === 0) {
            return {success: true};
        }
        const response = await this.fetch(`${this.baseUrl}/v1/image/batch`, {
            method: 'DELETE',
            headers: {
                'Authorization': this.authHeader,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({ids: imageIds}),
        });

        return await this.responseToDeleteResponse(response);
    }

    private mapRecordingToInternal(request: CreateHtmlCssRecordingRequest | CreateUrlRecordingRequest, in_batch: boolean) {
        switch (request.__type) {
            case 'html_css': {
                const {__type, google_fonts, ...shared_request} = request;
                return {
                    ...shared_request,
                    html: in_batch && request.html === '' ? undefined : request.html,
                    google_fonts: google_fonts === null ? null : this.mapGoogleFonts(google_fonts),
                };
            }
            case 'url': {
                const {__type, ...shared_request} = request;
                return {...shared_request, url: in_batch && request.url === '' ? undefined : request.url};
            }
            default:
                throw new Error("Unsupported request type");
        }
    }

    private mapToInternal(request: CreateHtmlCssImageRequest | CreateUrlImageRequest | CreateTemplatedImageRequest, in_batch: boolean): any {
        switch (request.__type) {
            case 'html_css':
                return this.mapHtmlCssToInternalRequest(request, in_batch);
            case 'url':
                return this.mapUrlToInternalRequest(request, in_batch);
            case 'templated':
                {
                    const {__type, ...templatedRequest} = request;
                    return templatedRequest;
                }
            default:
                throw new Error("Unsupported request type");
        }
    }

    async createImageBatch<T extends CreateHtmlCssImageRequest | CreateUrlImageRequest>(variations: T[], default_options?: T): Promise<CreateImageBatchResponse> {
        if (variations.length === 0) {
            return {success: true, images: []};
        }
        const internal_variations = variations.map(variation => this.mapToInternal(variation, true));
        let internal_default_option = default_options ? this.mapToInternal(default_options, true) : undefined;

        const batch_request = {
            variations: internal_variations,
            default_options: internal_default_option
        }


        const response = await this.fetch(`${this.baseUrl}/v1/image/batch`, {
            method: 'POST',
            headers: {
                'Authorization': this.authHeader,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify(batch_request),
        });
        return await this.responseToType<CreateImageBatchResponse>(response);


    }


    /** Create a template batch, preserving variation order and leaving merging to the API. */
    async createTemplatedImageBatch<T = Record<string, any>>(variations: TemplatedBatchImageOptions<T>[], default_options?: TemplatedBatchImageOptions<T>): Promise<CreateImageBatchResponse> {
        if (variations.length === 0) {
            return {success: true, images: []};
        }
        // Select only public batch fields, including when passed a single-image request.
        const map = (options: TemplatedBatchImageOptions<T>) => ({
            template_id: options.template_id,
            template_version: options.template_version,
            template_values: options.template_values,
            format: options.format
        });
        const response = await this.fetch(`${this.baseUrl}/v1/image/batch/templated`, {
            method: 'POST',
            headers: {'Authorization': this.authHeader, 'Content-Type': 'application/json'},
            body: JSON.stringify({variations: variations.map(map), default_options: default_options ? map(default_options) : undefined})
        });
        return await this.responseToType<CreateImageBatchResponse>(response);
    }

    generateTemplatedImageUrl<T extends Record<string, any>>(templateIdOrRequest: string | CreateTemplatedImageRequest<T>, templateValues?: T, templateVersion?: number, format?: RenderImageFormat): string {
        let request: CreateTemplatedImageRequest;
        if (typeof templateIdOrRequest === 'string') {
            request = new CreateTemplatedImageRequest({
                template_id: templateIdOrRequest,
                template_values: templateValues || {},
                template_version: templateVersion,
                format
            })
        } else {
            request = templateIdOrRequest;
        }


        const params = new URLSearchParams();
        if (request.template_version) {
            params.append('template_version', request.template_version.toString());
        }
        const sortedKeys = Object.keys(request.template_values).sort();
        for (const key of sortedKeys) {
            const value = (request.template_values as any)[key];
            if (value !== null && value !== undefined) {
                if (typeof value === 'object') {
                    // Serialize objects and arrays to JSON
                    params.append(key, JSON.stringify(value));
                } else {
                    // Primitive values (string, number, boolean) are appended directly
                    params.append(key, value.toString());
                }
            }
        }
        const queryString = params.toString();
        const token = this.generateHmacToken(queryString);
        const formatPath = request.format ? `/${request.format}` : '';
        return `${this.baseUrl}/v1/image/${request.template_id}/${token}${formatPath}${queryString ? '?' : ''}${queryString}`;
    }

    generateCreateAndRenderUrl(request: CreateUrlImageRequest): string {
        const params = new URLSearchParams();
        params.append('url', request.url);
        Object.entries(request)
            .filter(([key, _]) => key !== 'url' && key !== 'format' && key != 'pdf_options' && key !== 'dedupe_duration_s' && key !== 'request_overrides' && key !== '__type')
            .sort((a, b) => a[0].localeCompare(b[0]))
            .forEach(([key, value]) => {
                if (value !== undefined && value !== null && (value !== false || key === 'transparent_background')) {
                    if (key === 'headers') {
                        Object.entries(value as Record<string, string>).forEach(([name, headerValue]) => {
                            params.append('headers', `${name}:${headerValue}`);
                        });
                        return;
                    }
                    if (key === 'additional_header_origins') {
                        (value as string[]).forEach(origin => {
                            params.append('additional_header_origins', origin);
                        });
                        return;
                    }
                    params.append(key, value.toString())
                }
            });
        const queryString = params.toString();
        const token = this.generateHmacToken(queryString);
        const formatPath = request.format ? `/${request.format}` : '';
        return `${this.baseUrl}/v1/image/create-and-render/${this.apiId}/${token}${formatPath}?${queryString}`;
    }

    private async responseToType<T>(response: Response): Promise<T> {
        let response_json: Record<string, any>;

        try {
            response_json = await response.json() as Record<string, any>;
        } catch (e) {
            // Fallback for cases where the body is not JSON (e.g. 500 edge error)
            response_json = {
                error: 'Internal Server Error',
                message: `The server returned an unexpected response (Status: ${response.status}).`
            };
        }

        if (response.ok) {
            return { success: true, ...response_json } as T;
        } else {
            return { success: false, ...response_json } as T;
        }
    }

    private async responseToDeleteResponse(response: Response): Promise<DeleteImageResponse> {
        if (response.ok) {
            return {success: true};
        }

        return await this.responseToType<CreateImageErrorResponse>(response);
    }

    private mapHtmlCssToInternalRequest(request: CreateHtmlCssImageRequest, in_batch: boolean): InternalCreateHtmlCssImageRequest | InternalCreateHtmlCssImageRequestWithOptionalHtml {
        const {pdf_options, google_fonts, __type, ...shared_request} = request;
        let new_request: InternalCreateHtmlCssImageRequest|InternalCreateHtmlCssImageRequestWithOptionalHtml;
        if(in_batch){
            new_request = {...shared_request} as InternalCreateHtmlCssImageRequestWithOptionalHtml;
            if(new_request.html===''){
                new_request.html=undefined;
            }
        }else{
            new_request=  {...shared_request} as InternalCreateHtmlCssImageRequest;
        }

        new_request.pdf_options = this.mapPDFOptionsToInternal(pdf_options);
        new_request.google_fonts = this.mapGoogleFonts(google_fonts);
        return new_request;
    }

    private mapGoogleFonts(google_fonts?: string[]): string | undefined {
        if (google_fonts && google_fonts.length > 0) {
            const processed_fonts = google_fonts
                .map(font => font.trim().replace(/ /g, '+'))
                .filter(font => font.length > 0);
            return [...new Set(processed_fonts)].join('|');
        }
        return undefined;
    }

    private mapUrlToInternalRequest(request: CreateUrlImageRequest, in_batch: boolean): InternalCreateUrlImageRequest|InternalCreateUrlImageRequestWithOptionalUrl {
        const {pdf_options, __type, ...shared_request} = request;
        let new_request: InternalCreateUrlImageRequest|InternalCreateUrlImageRequestWithOptionalUrl;
        if(in_batch){
            new_request = {...shared_request} as InternalCreateUrlImageRequestWithOptionalUrl;
            if(new_request.url===''){
                new_request.url=undefined;
            }
        }else{
            new_request=  {...shared_request} as InternalCreateUrlImageRequest;
        }

        new_request.pdf_options = this.mapPDFOptionsToInternal(pdf_options);
        return new_request;
    }

    private mapPDFOptionsToInternal(pdf_options?: PDFOptions): InternalPDFOptions | undefined {
        if (pdf_options) {
            const {margins, page_height, page_width, ...shared_pdf_options} = pdf_options;
            const new_pdf_options: InternalPDFOptions = {
                ...shared_pdf_options
            };

            if (margins) {

                new_pdf_options.margins = [
                    this.pdfValueWithUnitsToString(margins.top),
                    this.pdfValueWithUnitsToString(margins.right),
                    this.pdfValueWithUnitsToString(margins.bottom),
                    this.pdfValueWithUnitsToString(margins.left)
                ]
            }
            if (page_height) {
                new_pdf_options.page_height = this.pdfValueWithUnitsToString(page_height);
            }
            if (page_width) {
                new_pdf_options.page_width = this.pdfValueWithUnitsToString(page_width);
            }
            return new_pdf_options;
        }
        return undefined;
    }


    private pdfValueWithUnitsToString(item: PdfValueInput) {
        if (typeof item === "number") {
            return `${item}px`;
        } else {
            return `${item.value}${item.unit}`;
        }
    }

    private generateHmacToken(queryString: string): string {
        return crypto
            .createHmac('sha256', this.apiKey)
            .update(queryString)
            .digest('hex');
    }


}
