// A local preview URL must never inherit a document MIME type from the file picker.
// Keep the original file intact for upload and let the player probe unknown formats.
export function localMediaUrl(file: File): string {
    const type = /^(audio|video)\/[a-z0-9.+-]+$/i.test(file.type)
        ? file.type
        : 'application/octet-stream'
    return URL.createObjectURL(file.slice(0, file.size, type))
}
