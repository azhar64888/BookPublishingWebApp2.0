const express = require('express');
const router = express.Router();
const Book = require('../models/Book');
const Review = require('../models/Review');

// Middleware to check authentication
const isAuthenticated = (req, res, next) => {
    if (req.isAuthenticated()) {
        return next();
    }
    req.session.error = 'Please login to access this page';
    res.redirect('/login');
};

// Get reviews for a book
router.get('/reviews/:bookId', isAuthenticated, async (req, res) => {
    try {
        const book = await Book.findById(req.params.bookId)
            .populate('author', 'username profilePicture');
        
        if (!book) {
            return res.status(404).json({ error: 'Book not found' });
        }

        const reviews = await Review.find({ book: req.params.bookId })
            .populate('user', 'username profilePicture')
            .populate({
                path: 'replies.user',
                select: 'username profilePicture'
            })
            .sort({ createdAt: -1 });

        console.log('Reviews fetched:', {
            bookId: req.params.bookId,
            bookAuthor: book.author._id,
            currentUser: req.user ? req.user._id : 'No user',
            reviewsCount: reviews.length
        });

        res.json({
            book: {
                _id: book._id,
                title: book.title,
                coverImage: book.coverImage,
                author: {
                    _id: book.author._id,
                    username: book.author.username
                },
                description: book.description
            },
            reviews: reviews,
            user: req.user ? { 
                _id: req.user._id,
                username: req.user.username
            } : null
        });
    } catch (error) {
        console.error('Error fetching reviews:', error);
        res.status(500).json({ error: 'Error fetching reviews' });
    }
});

// Add a review
router.post('/reviews/:bookId', isAuthenticated, async (req, res) => {
    try {
        const { rating, comment } = req.body;
        const bookId = req.params.bookId;

        // Check if book exists
        const book = await Book.findById(bookId);
        if (!book) {
            return res.status(404).json({ error: 'Book not found' });
        }

        // Check if user is the author (cannot review own book)
        if (book.author.toString() === req.user._id.toString()) {
            return res.status(400).json({ error: 'You cannot review your own book' });
        }

        // Check if user already reviewed this book
        const existingReview = await Review.findOne({
            book: bookId,
            user: req.user._id
        });

        if (existingReview) {
            return res.status(400).json({ error: 'You have already reviewed this book' });
        }

        // Create new review
        const review = new Review({
            book: bookId,
            user: req.user._id,
            rating: parseInt(rating),
            comment: comment.trim()
        });

        await review.save();

        // Update book's average rating and total reviews
        const reviews = await Review.find({ book: bookId });
        const totalRating = reviews.reduce((sum, rev) => sum + rev.rating, 0);
        book.averageRating = totalRating / reviews.length;
        book.totalReviews = reviews.length;
        await book.save();

        // Return the new review with populated user data
        const populatedReview = await Review.findById(review._id)
            .populate('user', 'username profilePicture');

        res.json({
            success: true,
            review: populatedReview,
            averageRating: book.averageRating,
            totalReviews: book.totalReviews
        });
    } catch (error) {
        console.error('Error adding review:', error);
        res.status(500).json({ error: 'Error adding review' });
    }
});

// Edit a review
router.put('/reviews/:reviewId', isAuthenticated, async (req, res) => {
    try {
        const { rating, comment } = req.body;
        const reviewId = req.params.reviewId;

        const review = await Review.findById(reviewId);
        if (!review) {
            return res.status(404).json({ error: 'Review not found' });
        }

        // Check if user owns the review
        if (review.user.toString() !== req.user._id.toString()) {
            return res.status(403).json({ error: 'Unauthorized' });
        }

        // Update review
        review.rating = parseInt(rating);
        review.comment = comment.trim();
        review.updatedAt = Date.now();
        await review.save();

        // Update book's average rating
        const book = await Book.findById(review.book);
        const reviews = await Review.find({ book: review.book });
        const totalRating = reviews.reduce((sum, rev) => sum + rev.rating, 0);
        book.averageRating = totalRating / reviews.length;
        await book.save();

        res.json({
            success: true,
            review: review,
            averageRating: book.averageRating
        });
    } catch (error) {
        console.error('Error editing review:', error);
        res.status(500).json({ error: 'Error editing review' });
    }
});

// Delete a review
router.delete('/reviews/:reviewId', isAuthenticated, async (req, res) => {
    try {
        const review = await Review.findById(req.params.reviewId);
        if (!review) {
            return res.status(404).json({ error: 'Review not found' });
        }

        // Check if user owns the review or is the book author
        const book = await Book.findById(review.book);
        const isOwner = review.user.toString() === req.user._id.toString();
        const isAuthor = book.author.toString() === req.user._id.toString();

        if (!isOwner && !isAuthor) {
            return res.status(403).json({ error: 'Unauthorized' });
        }

        await Review.findByIdAndDelete(req.params.reviewId);

        // Update book's average rating and total reviews
        const reviews = await Review.find({ book: review.book });
        if (reviews.length > 0) {
            const totalRating = reviews.reduce((sum, rev) => sum + rev.rating, 0);
            book.averageRating = totalRating / reviews.length;
        } else {
            book.averageRating = 0;
        }
        book.totalReviews = reviews.length;
        await book.save();

        res.json({
            success: true,
            averageRating: book.averageRating,
            totalReviews: book.totalReviews
        });
    } catch (error) {
        console.error('Error deleting review:', error);
        res.status(500).json({ error: 'Error deleting review' });
    }
});

// Like a review
router.post('/reviews/:reviewId/like', isAuthenticated, async (req, res) => {
    try {
        const review = await Review.findById(req.params.reviewId);
        if (!review) {
            return res.status(404).json({ error: 'Review not found' });
        }

        // Check if user already liked
        const alreadyLiked = review.likes.includes(req.user._id);
        const alreadyDisliked = review.dislikes.includes(req.user._id);

        if (alreadyLiked) {
            // Remove like
            review.likes.pull(req.user._id);
        } else {
            // Add like and remove dislike if exists
            review.likes.push(req.user._id);
            if (alreadyDisliked) {
                review.dislikes.pull(req.user._id);
            }
        }

        await review.save();
        res.json({
            success: true,
            likes: review.likes.length,
            dislikes: review.dislikes.length,
            userLiked: !alreadyLiked,
            userDisliked: false
        });
    } catch (error) {
        console.error('Error liking review:', error);
        res.status(500).json({ error: 'Error liking review' });
    }
});

// Dislike a review
router.post('/reviews/:reviewId/dislike', isAuthenticated, async (req, res) => {
    try {
        const review = await Review.findById(req.params.reviewId);
        if (!review) {
            return res.status(404).json({ error: 'Review not found' });
        }

        // Check if user already disliked
        const alreadyDisliked = review.dislikes.includes(req.user._id);
        const alreadyLiked = review.likes.includes(req.user._id);

        if (alreadyDisliked) {
            // Remove dislike
            review.dislikes.pull(req.user._id);
        } else {
            // Add dislike and remove like if exists
            review.dislikes.push(req.user._id);
            if (alreadyLiked) {
                review.likes.pull(req.user._id);
            }
        }

        await review.save();
        res.json({
            success: true,
            likes: review.likes.length,
            dislikes: review.dislikes.length,
            userLiked: false,
            userDisliked: !alreadyDisliked
        });
    } catch (error) {
        console.error('Error disliking review:', error);
        res.status(500).json({ error: 'Error disliking review' });
    }
});

// Add reply to a review
router.post('/reviews/:reviewId/reply', isAuthenticated, async (req, res) => {
    try {
        const { comment } = req.body;
        const review = await Review.findById(req.params.reviewId);
        
        if (!review) {
            return res.status(404).json({ error: 'Review not found' });
        }

        // Check if user is the book author (only author can reply)
        const book = await Book.findById(review.book);
        if (book.author.toString() !== req.user._id.toString()) {
            return res.status(403).json({ error: 'Only the book author can reply to reviews' });
        }

        // Add reply
        review.replies.push({
            user: req.user._id,
            comment: comment.trim()
        });

        await review.save();

        // Populate the new reply with user data
        const populatedReview = await Review.findById(review._id)
            .populate('replies.user', 'username profilePicture');

        const newReply = populatedReview.replies[populatedReview.replies.length - 1];
        
        res.json({
            success: true,
            reply: newReply
        });
    } catch (error) {
        console.error('Error adding reply:', error);
        res.status(500).json({ error: 'Error adding reply' });
    }
});

// Delete a reply
router.delete('/reviews/:reviewId/reply/:replyId', isAuthenticated, async (req, res) => {
    try {
        const review = await Review.findById(req.params.reviewId);
        if (!review) {
            return res.status(404).json({ error: 'Review not found' });
        }

        // Find the reply
        const replyIndex = review.replies.findIndex(
            reply => reply._id.toString() === req.params.replyId
        );

        if (replyIndex === -1) {
            return res.status(404).json({ error: 'Reply not found' });
        }

        // Check if user owns the reply or is the book author
        const book = await Book.findById(review.book);
        const reply = review.replies[replyIndex];
        const isReplyOwner = reply.user.toString() === req.user._id.toString();
        const isBookAuthor = book.author.toString() === req.user._id.toString();

        if (!isReplyOwner && !isBookAuthor) {
            return res.status(403).json({ error: 'Unauthorized' });
        }

        // Remove the reply
        review.replies.splice(replyIndex, 1);
        await review.save();

        res.json({ success: true });
    } catch (error) {
        console.error('Error deleting reply:', error);
        res.status(500).json({ error: 'Error deleting reply' });
    }
});

module.exports = router;